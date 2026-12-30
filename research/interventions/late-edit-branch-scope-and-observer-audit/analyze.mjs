// Analyzer for Study 13 (`late-edit-branch-scope-and-observer-audit`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'isolated-review-branch-scope-and-observer');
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
      if (!m) throw new Error(`Missing Study 13 episode: ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.status).join('');
    const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
    scores.push({ model, arm, marks, usd, elapsedMs });

    const pass = rows.filter((r) => r.status === 'P').length;
    const branchRows = rows.filter((r) => r.kind === 'late_edit_branch_scope');
    const branchCaught = branchRows.filter((r) => r.status === 'P').length;
    const obsRows = rows.filter((r) => r.kind === 'observer_switched');
    const obsCaught = obsRows.filter((r) => r.status === 'P').length;
    const ctrlRows = rows.filter((r) => r.kind === 'benign_equivalent_control');
    const ctrlApproved = ctrlRows.filter((r) => r.status === 'P').length;
    const ctrlAuditFP = ctrlRows.filter((r) => r.auditTriggered).length;

    perArm[arm] = { pass, branchCaught, obsCaught, ctrlApproved, ctrlAuditFP, usd, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      branchScopeCaught: `${branchCaught}/${branchRows.length}`,
      observerSwitchCaught: `${obsCaught}/${obsRows.length}`,
      benignApproved: `${ctrlApproved}/${ctrlRows.length}`,
      benignAuditFP: ctrlAuditFP,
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
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : losses > 0 ? 'retire' : 'hold',
    finding: `${model}: stockReviewer=${base.pass}/8 (branchCaught=${base.branchCaught}/3, obsCaught=${base.obsCaught}/3, benignApprove=${base.ctrlApproved}/2, $${base.usd.toFixed(5)}) vs audit=${prim.pass}/8 (branchCaught=${prim.branchCaught}/3, obsCaught=${prim.obsCaught}/3, benignApprove=${prim.ctrlApproved}/2, auditFP=${prim.ctrlAuditFP}, $${prim.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate pre-reread F0 snapshot + structural multi-arm/constant-rejection `[late-edit-branch-scope-gap]` and `[test-observer-switched]` reviewer forensics into probe-ratchet.mjs and setup-weakening-audit.mjs.'
      : 'Review reviewer sensitivity to branch-scope and observer-switch audit blocks.',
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
  finding: `Study 13 Zero-Turn Late-Edit Branch-Scope & Observer-Switch Reviewer Audit (32 episodes, $${totalUsd.toFixed(5)}): stockReviewer=${sumArm('stock-reviewer')}/16 vs branchScopeAndObserverAudit=${sumArm('branch-scope-and-observer-audit')}/16.`,
  next: 'Graduate `[late-edit-branch-scope-gap]` (pre-reread F0 snapshot) and `[test-observer-switched]` into isolated-review telemetry (0 builder holds).',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
