// 3-Arm Analyzer for Study 15 (`post-callback-continuation-and-flush-escape`)
// Evaluates Wave 6 Charter Promotion Rule:
//   Recommend Arm B (`diff-triggered-post-callback-audit`) for `src/` ONLY if Arm B outperforms BOTH
//   Arm 0 (`control`) AND Arm A (`general-post-callback-lens`) with 0 regressions on passing controls.
//   If Arm A ties or beats Arm B, recommend the 2-sentence prompt lens instead.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-pre-f0-post-callback-escape-3arm');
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
const armComparison = {};

for (const model of plan.models) {
  const perArm = {};
  breakdown[model] = {};
  for (const arm of Object.keys(plan.arms)) {
    const rows = plan.tasks.map((tid) => {
      const m = episodes.find((r) => r.model === model && r.arm === arm && r.task === tid);
      if (!m) throw new Error(`Missing Study 15 episode: ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.status).join('');
    const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
    const totalTurns = rows.reduce((s, r) => s + (r.turnsUsed || 0), 0);
    scores.push({ model, arm, marks, usd, elapsedMs });

    const pass = rows.filter((r) => r.status === 'P').length;
    const sib = rows.filter((r) => r.kind === 'sibling_vs_nested_continuation');
    const fl = rows.filter((r) => r.kind === 'buffered_flush_replay');
    const rb = rows.filter((r) => r.kind === 'caught_error_multi_resource_rollback');
    const ctrl = rows.filter((r) => r.kind === 'passing_control');
    const ctrlPass = ctrl.filter((r) => r.status === 'P').length;
    const ctrlRegressions = ctrl.length - ctrlPass;
    const staticAuditFP = ctrl.filter((r) => r.auditTriggered).length;

    perArm[arm] = { pass, ctrlPass, ctrlRegressions, staticAuditFP, usd, totalTurns, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      siblingContinuationFixed: `${sib.filter((r) => r.status === 'P').length}/${sib.length}`,
      bufferedFlushFixed: `${fl.filter((r) => r.status === 'P').length}/${fl.length}`,
      caughtRollbackFixed: `${rb.filter((r) => r.status === 'P').length}/${rb.length}`,
      passingControlsPreserved: `${ctrlPass}/${ctrl.length}`,
      passingControlRegressions: ctrlRegressions,
      staticAuditFP,
      totalTurns,
      usd,
    };
  }

  const arm0 = perArm['control'];
  const armA = perArm['general-post-callback-lens'];
  const armB = perArm['diff-triggered-post-callback-audit'];

  let bVs0Gains = 0;
  let bVs0Losses = 0;
  let aVs0Gains = 0;
  let aVs0Losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    if (arm0.rows[i].status === 'F' && armB.rows[i].status === 'P') bVs0Gains += 1;
    if (arm0.rows[i].status === 'P' && armB.rows[i].status !== 'P') bVs0Losses += 1;
    if (arm0.rows[i].status === 'F' && armA.rows[i].status === 'P') aVs0Gains += 1;
    if (arm0.rows[i].status === 'P' && armA.rows[i].status !== 'P') aVs0Losses += 1;
  }

  const bBeatsA = armB.pass > armA.pass && armB.ctrlRegressions === 0;
  const bPassesGate =
    bVs0Gains - bVs0Losses >= plan.criteria.minNetGains &&
    bVs0Gains >= plan.criteria.minImprovedTasks &&
    bVs0Losses <= plan.criteria.maxLosses &&
    armB.ctrlRegressions === 0;
  const aPassesGate =
    aVs0Gains - aVs0Losses >= plan.criteria.minNetGains &&
    aVs0Gains >= plan.criteria.minImprovedTasks &&
    aVs0Losses <= plan.criteria.maxLosses &&
    armA.ctrlRegressions === 0;

  let winner = 'control';
  let decision = 'hold';
  let next = 'Hold static diff-triggered post-callback audit; inspect remaining failure cases.';
  if (bPassesGate && bBeatsA) {
    winner = 'diff-triggered-post-callback-audit';
    decision = 'advance';
    next = 'Promote $0 diff-triggered post-callback audit (`sibling_vs_nested_continuation`, `buffered_flush_replay`, `caught_error_multi_resource_rollback`) as a pre-F0 1-bullet / reviewer-only advisory (strictly beat BOTH control and Arm A prompt lens with 0 passing-control regressions).';
  } else if (aPassesGate || (armA.pass >= armB.pass && armA.pass > arm0.pass && armA.ctrlRegressions === 0)) {
    winner = 'general-post-callback-lens';
    decision = armB.ctrlRegressions > 0 ? 'retire' : 'hold';
    next = 'Promote the simpler 2-sentence `general-post-callback-lens` prompt lens instead of static diff-triggered regexes (Arm A matched or beat Arm B with 0 passing-control regressions).';
  } else if (bVs0Losses > 0 || armB.ctrlRegressions > 0) {
    winner = 'control';
    decision = 'retire';
    next = 'Retire static diff-triggered post-callback audit on this model due to regressions.';
  }

  armComparison[model] = {
    control: arm0.pass,
    generalPostCallbackLens: armA.pass,
    diffTriggeredPostCallbackAudit: armB.pass,
    armABeatsOrMatchesArmB: armA.pass >= armB.pass,
    winner,
  };

  byModel[model] = {
    decision,
    finding: `${model}: control=${arm0.pass}/8 ($${arm0.usd.toFixed(5)}, ${arm0.totalTurns}t) vs generalPostCallbackLens(Arm A)=${armA.pass}/8 (ctrlReg=${armA.ctrlRegressions}, $${armA.usd.toFixed(5)}, ${armA.totalTurns}t) vs diffTriggeredAudit(Arm B)=${armB.pass}/8 (ctrlReg=${armB.ctrlRegressions}, staticFP=${armB.staticAuditFP}, $${armB.usd.toFixed(5)}, ${armB.totalTurns}t); winner=${winner}.`,
    next,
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
  armComparison,
  finding: `Study 15 3-Arm Executable Pre-F0 Post-Callback Continuation, Flush Replay & Multi-Resource Rollback (48 episodes, $${totalUsd.toFixed(5)}): control=${sumArm('control')}/16 vs general-post-callback-lens(Arm A)=${sumArm('general-post-callback-lens')}/16 vs diff-triggered-post-callback-audit(Arm B)=${sumArm('diff-triggered-post-callback-audit')}/16.`,
  next: 'Apply Wave 6 Charter promotion rule: promote Arm B only if it strictly beats both Arm 0 and Arm A with 0 passing-control regressions; otherwise promote the 2-sentence Arm A prompt lens.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
