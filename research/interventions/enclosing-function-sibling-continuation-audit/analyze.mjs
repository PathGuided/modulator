// Analyzer for Study 20 (`enclosing-function-sibling-continuation-audit`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-sibling-continuation-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
checkPlan(plan);
const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const scores = [];
const byModel = {};
const breakdown = {};

for (const model of plan.models) {
  const perArm = {};
  breakdown[model] = {};
  for (const arm of Object.keys(plan.arms)) {
    const rows = plan.tasks.map((tid) => {
      const m = episodes.find((r) => r.model === model && r.arm === arm && r.task === tid);
      if (!m) throw new Error(`Missing Study 20 episode: ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.status).join('');
    const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
    const totalTurns = rows.reduce((s, r) => s + (r.turnsUsed || 0), 0);
    scores.push({ model, arm, marks, usd, elapsedMs });

    const pass = rows.filter((r) => r.status === 'P').length;
    const targetRows = rows.filter((r) => r.kind === 'target');
    const ctrlRows = rows.filter((r) => r.kind === 'control');
    const ctrlPass = ctrlRows.filter((r) => r.status === 'P').length;
    const staticFP = ctrlRows.filter((r) => r.auditTriggered).length;
    // Original runs collapsed untracked JS and Python test directories.
    const measured = targetRows.filter((r) => r.includesNewSources || r.lang === 'go');
    const discCount = measured.filter((r) => r.discriminatingTest).length;
    const discRate = measured.length === targetRows.length
      ? `${discCount}/${measured.length}`
      : `${discCount}/${measured.length} Go only (JS/Python unknown)`;

    perArm[arm] = {
      pass,
      targetPass: targetRows.filter((r) => r.status === 'P').length,
      ctrlPass,
      ctrlReg: ctrlRows.length - ctrlPass,
      staticFP,
      discRate,
      usd,
      totalTurns,
      rows,
    };
    breakdown[model][arm] = {
      pass: `${pass}/${rows.length}`,
      targetsFixed: `${perArm[arm].targetPass}/${targetRows.length}`,
      discriminatingTestsAuthored: discRate,
      controlsPreserved: `${ctrlPass}/${ctrlRows.length}`,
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
    if (base.rows[i].status !== 'P' && prim.rows[i].status === 'P') validGains += 1;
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
    prim.ctrlReg === 0 &&
    prim.staticFP === 0;

  const asymmetryCount = prim.rows.filter((row) => row.triggers.includes('dry_run_vs_live_depth_asymmetry')).length;
  byModel[model] = {
    decision: advance ? 'advance' : losses > 0 || prim.ctrlReg > 0 || prim.staticFP > 0 ? 'retire' : 'hold',
    finding: `${model}: stock=${base.pass}/8 (disc=${base.discRate}, $${base.usd.toFixed(5)}, ${base.totalTurns}t) vs siblingAudit=${prim.pass}/8 (disc=${prim.discRate}, gains=${validGains}, losses=${losses}, staticFP=${prim.staticFP}, asymmetry hints=${asymmetryCount}, $${prim.usd.toFixed(5)}, ${prim.totalTurns}t).`,
    next: advance
      ? 'Advance the enclosing-function advisory. Evaluate the contribution of dry-run asymmetry separately.'
      : 'Hold before graduation on this profile; review remaining failures.',
  };
}

const totalUsd = Number(episodes.reduce((s, r) => s + r.costUsd, 0).toFixed(5));
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
const result = {
  planHash: digest(plan),
  date: new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  breakdown,
  finding: `Study 20 Enclosing-Function Sibling Continuation Scope Audit (32 episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock')}/16 vs siblingContinuationAudit=${sumArm('enclosing-function-sibling-continuation-audit')}/16.`,
  next: 'Graduate standalone `[sibling-continuation-audit]` for profiles clearing the advance gate with 0 control FP across 009+006/008+005.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
