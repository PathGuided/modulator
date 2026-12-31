// Analyzer for Study 17 (`evaluator-field-and-registration-parity`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-evaluator-registration-parity');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const { planHash, date } = episodes[0] ?? {};
if (episodes.some((row) => row.planHash !== planHash || row.date !== date)) {
  throw new Error('Mixed plans or trial dates');
}
const { scores } = score(plan, {
  planHash, date,
  outcomes: episodes.map((row) => ({ ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs })),
});
// Keep the episode ledger's six-decimal precision when serializing arm totals.
for (const row of scores) row.usd = Number(row.usd.toFixed(6));
const byModel = {};
const breakdown = {};

for (const model of plan.models) {
  const perArm = {};
  breakdown[model] = {};
  for (const arm of Object.keys(plan.arms)) {
    const rows = plan.tasks.map((tid) => {
      const m = episodes.find((r) => r.model === model && r.arm === arm && r.task === tid);
      if (!m) throw new Error(`Missing Study 17 episode: ${model} | ${arm} | ${tid}`);
      return m;
    });
    const { usd } = scores.find((row) => row.model === model && row.arm === arm);
    const totalTurns = rows.reduce((s, r) => s + (r.turnsUsed || 0), 0);
    const pass = rows.filter((r) => r.status === 'P').length;
    const mechA = rows.filter((r) => r.kind === 'visitor_vs_evaluator_field_gap');
    const mechB = rows.filter((r) => r.kind === 'attribute_presence_vs_mode_values');
    const mechC = rows.filter((r) => r.kind === 'map_delete_reinsert_order_loss' || r.kind === 'secondary_alias_exclusivity_gap');
    const ctrl = rows.filter((r) => r.kind === 'passing_control');
    const ctrlPass = ctrl.filter((r) => r.status === 'P').length;
    const staticFP = ctrl.filter((r) => r.auditTriggered).length;

    perArm[arm] = { pass, ctrlPass, ctrlReg: ctrl.length - ctrlPass, staticFP, usd, totalTurns, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      evaluatorFieldGapFixed: `${mechA.filter((r) => r.status === 'P').length}/${mechA.length}`,
      registrationModeParityFixed: `${mechB.filter((r) => r.status === 'P').length}/${mechB.length}`,
      orderAndAliasParityFixed: `${mechC.filter((r) => r.status === 'P').length}/${mechC.length}`,
      passingControlsPreserved: `${ctrlPass}/${ctrl.length}`,
      staticAuditFP: staticFP,
      totalTurns,
      usd,
    };
  }

  const base = perArm[plan.primary[0]];
  const prim = perArm[plan.primary[1]];
  let validGains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    if (base.rows[i].status === 'F' && prim.rows[i].status === 'P') validGains += 1;
    if (base.rows[i].status === 'P' && prim.rows[i].status !== 'P') losses += 1;
  }
  const baseCpp = base.pass > 0 ? base.usd / base.pass : Infinity;
  const primCpp = prim.pass > 0 ? prim.usd / prim.pass : Infinity;
  const cppRatio = Number.isFinite(baseCpp) && baseCpp > 0 ? primCpp / baseCpp : 1;
  const advance =
    validGains - losses >= plan.criteria.minNetGains &&
    validGains >= plan.criteria.minImprovedTasks &&
    losses <= plan.criteria.maxLosses &&
    cppRatio <= plan.criteria.maxCostPerPassRatio &&
    prim.ctrlReg === 0;

  byModel[model] = {
    decision: advance ? 'advance' : losses > 0 || prim.ctrlReg > 0 ? 'retire' : 'hold',
    finding: `${model}: stock=${base.pass}/8 ($${base.usd.toFixed(5)}, ${base.totalTurns}t) vs repoAnchoredParity=${prim.pass}/8 (gains=${validGains}, losses=${losses}, ctrlReg=${prim.ctrlReg}, staticFP=${prim.staticFP}, $${prim.usd.toFixed(5)}, ${prim.totalTurns}t).`,
    next: advance
      ? 'Graduate $0 repo-anchored `visitor_vs_evaluator_field_gap` and `attribute_presence_vs_mode_values` parity notes as a pre-F0 1-bullet first-green advisory / reviewer block (0 finish holds).'
      : 'Inspect missed parity gaps or regressions before graduation on this profile.',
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
  finding: `Study 17 Repo-Anchored Evaluator-Field, Registration-Mode & Order/Alias Parity Audit (32 episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock')}/16 vs repo-anchored-parity-audit=${sumArm('repo-anchored-parity-audit')}/16.`,
  next: 'Graduate repo-anchored evaluator-slot and multi-valued attribute cross-referencing for profiles clearing the advance gate with 0 passing-control FP.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
