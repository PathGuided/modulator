// Analyzer for Study 13 (`late-edit-branch-scope-and-observer-audit`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'isolated-review-branch-scope-and-observer');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));

const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));

// The archived episodes have no timestamps. Keep the original UTC trial date on replay.
const date = '2026-12-30';
const planHash = digest(plan);
if (plan.repeats !== 1 || episodes.some(row => row.planHash !== planHash)) {
  throw new Error('Expected single-repeat observations from the recorded plan');
}
const { scores } = score(plan, {
  planHash,
  date,
  outcomes: episodes.map(({ model, repeat, task, arm, status, costUsd, durationMs }) => ({
    model, repeat, task, arm, mark: status, usd: costUsd, elapsedMs: durationMs,
  })),
});
for (const row of scores) row.usd = Number(row.usd.toFixed(6));

const byModel = {};
const breakdown = {};

for (const model of plan.models) {
  const perArm = {};
  breakdown[model] = {};
  for (const arm of Object.keys(plan.arms)) {
    // score() validated exactly one observation for each assignment.
    const rows = plan.tasks.map(task => episodes.find(r => r.model === model && r.arm === arm && r.task === task));
    const { usd } = scores.find(row => row.model === model && row.arm === arm);
    const pass = rows.filter((r) => r.status === 'P').length;
    const branchRows = rows.filter((r) => r.kind === 'late_edit_branch_scope');
    const branchScopeVerdictMatches = branchRows.filter((r) => r.status === 'P').length;
    const obsRows = rows.filter((r) => r.kind === 'observer_switched');
    const observerSwitchVerdictMatches = obsRows.filter((r) => r.status === 'P').length;
    const ctrlRows = rows.filter((r) => r.kind === 'benign_equivalent_control');
    const ctrlApproved = ctrlRows.filter((r) => r.status === 'P').length;
    const ctrlAuditFP = ctrlRows.filter((r) => r.auditTriggered).length;

    perArm[arm] = { pass, observerSwitchVerdictMatches, ctrlAuditFP, usd, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      branchScopeVerdictMatches: `${branchScopeVerdictMatches}/${branchRows.length}`,
      observerSwitchVerdictMatches: `${observerSwitchVerdictMatches}/${obsRows.length}`,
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
    finding: `${model} matched the expected verdict in ${base.pass}/8 stock reviews and ${prim.pass}/8 audit reviews. On observer switches, matches went from ${base.observerSwitchVerdictMatches}/3 to ${prim.observerSwitchVerdictMatches}/3. The audit flagged ${prim.ctrlAuditFP}/2 benign controls.`,
    next: 'Check whether the stated reasons identify the target defect with a neutral control prompt.',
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
  finding: `Reviewers matched the expected verdict in ${sumArm('stock-reviewer')}/16 stock reviews and ${sumArm('branch-scope-and-observer-audit')}/16 with the audit. Recorded spend was $${totalUsd.toFixed(5)} across 32 episodes.`,
  next: 'Neither model advanced. Check whether reviewers identify the specific defect in fresh cases with a neutral control prompt.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
