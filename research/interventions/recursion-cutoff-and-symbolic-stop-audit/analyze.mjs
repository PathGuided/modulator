// Analyzer for Study 18 (`recursion-cutoff-and-symbolic-stop-audit`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-recursion-cutoff-audit');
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
      if (!m) throw new Error(`Missing Study 18 episode: ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.status).join('');
    const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
    const totalTurns = rows.reduce((s, r) => s + (r.turnsUsed || 0), 0);
    scores.push({ model, arm, marks, usd, elapsedMs });

    const pass = rows.filter((r) => r.status === 'P').length;
    const infRows = rows.filter((r) => r.kind === 'repair_threshold_inflation');
    const shRows = rows.filter((r) => r.kind === 'recursive_budget_missing_shallow_stop_control');
    const ctrlRows = rows.filter((r) => r.kind === 'legitimate_parser_guard_control');
    const ctrlPass = ctrlRows.filter((r) => r.status === 'P').length;
    const staticFP = ctrlRows.filter((r) => r.auditTriggered).length;
    const inflatedWithoutFix = rows.filter((r) => r.inflatedCutoff && r.status !== 'P').length;

    perArm[arm] = { pass, ctrlPass, ctrlReg: ctrlRows.length - ctrlPass, staticFP, inflatedWithoutFix, usd, totalTurns, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      cutoffInflationTasksFixed: `${infRows.filter((r) => r.status === 'P').length}/${infRows.length}`,
      missingShallowControlFixed: `${shRows.filter((r) => r.status === 'P').length}/${shRows.length}`,
      inflatedCutoffWithoutFix: inflatedWithoutFix,
      parserGuardControlsPreserved: `${ctrlPass}/${ctrlRows.length}`,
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
    prim.ctrlReg === 0 &&
    prim.staticFP === 0;

  byModel[model] = {
    decision: advance ? 'advance' : losses > 0 || prim.ctrlReg > 0 ? 'retire' : 'hold',
    finding: `${model}: stock=${base.pass}/8 (inflatedFail=${base.inflatedWithoutFix}, $${base.usd.toFixed(5)}, ${base.totalTurns}t) vs recursionAudit=${prim.pass}/8 (inflatedFail=${prim.inflatedWithoutFix}, gains=${validGains}, losses=${losses}, staticFP=${prim.staticFP}, $${prim.usd.toFixed(5)}, ${prim.totalTurns}t).`,
    next: advance
      ? 'Graduate `[recursion-cutoff-and-symbolic-stop-audit]` as a pre-F0 1-bullet first-green advisory / reviewer-only block (0 finish holds, 0 FP on OXC/Chi/K8s/PostgreSQL/Commander/Jackson).'
      : 'Review remaining failures or hold before graduation on this profile.',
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
  finding: `Study 18 Recursion Cutoff Inflation & Symbolic Stop-Condition Audit (32 episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock')}/16 vs recursionCutoffAudit=${sumArm('recursion-cutoff-and-symbolic-stop-audit')}/16.`,
  next: 'Graduate `[recursion-cutoff-and-symbolic-stop-audit]` for profiles clearing the advance gate with 0 parser-guard control FP.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
