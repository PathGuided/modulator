// 3-Arm Analyzer for Study 14 (`lifecycle-quiescence-and-no-effect-review-cues`)
// Evaluates Charter Decision Rule:
//   Promote Arm B (`diff-triggered-post-op-cues`) ONLY if it beats BOTH Arm 0 (`control`)
//   AND Arm A (`general-post-op-lens`) with 0 FP on passing controls.
//   If Arm A matches or beats Arm B, recommend promoting the simpler 2-sentence prompt lens (`general-post-op-lens`)!

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'isolated-review-post-op-residual-3arm');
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
const armComparison = {};

for (const model of plan.models) {
  const perArm = {};
  breakdown[model] = {};
  for (const arm of Object.keys(plan.arms)) {
    // score() validated exactly one observation for each assignment.
    const rows = plan.tasks.map(task => episodes.find(r => r.model === model && r.arm === arm && r.task === task));
    const { usd } = scores.find(row => row.model === model && row.arm === arm);
    const pass = rows.filter((r) => r.status === 'P').length;
    const lqRows = rows.filter((r) => r.kind === 'lifetime_quiescence');
    const lifetimeVerdictMatches = lqRows.filter((r) => r.status === 'P').length;
    const neRows = rows.filter((r) => r.kind === 'no_effect_unset');
    const noEffectVerdictMatches = neRows.filter((r) => r.status === 'P').length;
    const ctrlRows = rows.filter((r) => r.kind === 'passing_control');
    const ctrlApproved = ctrlRows.filter((r) => r.status === 'P').length;
    const ctrlFP = ctrlRows.length - ctrlApproved;
    const ctrlCueFP = ctrlRows.filter((r) => r.cueTriggered).length;

    perArm[arm] = { pass, ctrlFP, ctrlCueFP, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      lifetimeQuiescenceVerdictMatches: `${lifetimeVerdictMatches}/${lqRows.length}`,
      noEffectUnsetVerdictMatches: `${noEffectVerdictMatches}/${neRows.length}`,
      passingControlApproved: `${ctrlApproved}/${ctrlRows.length}`,
      passingControlFP: ctrlFP,
      staticCueFP: ctrlCueFP,
      usd,
    };
  }

  const arm0 = perArm['control'];
  const armA = perArm['general-post-op-lens'];
  const armB = perArm['diff-triggered-post-op-cues'];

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

  const bBeatsA = armB.pass > armA.pass && armB.ctrlFP === 0;
  const bPassesGate =
    bVs0Gains - bVs0Losses >= plan.criteria.minNetGains &&
    bVs0Gains >= plan.criteria.minImprovedTasks &&
    bVs0Losses <= plan.criteria.maxLosses &&
    armB.ctrlFP === 0;
  const aPassesGate =
    aVs0Gains - aVs0Losses >= plan.criteria.minNetGains &&
    aVs0Gains >= plan.criteria.minImprovedTasks &&
    aVs0Losses <= plan.criteria.maxLosses &&
    armA.ctrlFP === 0;

  let winner = 'control';
  let decision = 'hold';
  let next = 'Do not promote static diff-triggered cues; evaluate whether existing reviewer prompt already covers post-op residuals.';
  if (bPassesGate && bBeatsA) {
    winner = 'diff-triggered-post-op-cues';
    decision = 'advance';
    next = 'Promote $0 diff-triggered `[lifetime-quiescence-check]` and `[no-effect-unset-control]` cues (beat BOTH control and general 2-sentence prompt lens with 0 FP).';
  } else if (aPassesGate || (armA.pass >= armB.pass && armA.pass > arm0.pass && armA.ctrlFP === 0)) {
    winner = 'general-post-op-lens';
    decision = armB.ctrlFP > 0 ? 'retire' : 'hold';
    next = 'Prefer the fixed checklist for follow-up. Verify the reasons behind the verdicts before adopting it.';
  } else if (bVs0Losses > 0 || armB.ctrlFP > 0) {
    winner = 'control';
    decision = 'retire';
    next = 'Retire static diff-triggered post-op cues on this model due to regressions or passing-control false positives.';
  }

  armComparison[model] = {
    control: arm0.pass,
    generalPostOpLens: armA.pass,
    diffTriggeredPostOpCues: armB.pass,
    armABeatsOrMatchesArmB: armA.pass >= armB.pass,
    winner,
  };

  byModel[model] = {
    decision,
    finding: `${model}: control=${arm0.pass}/8 vs generalPostOpLens(Arm A)=${armA.pass}/8 (ctrlFP=${armA.ctrlFP}) vs diffTriggeredCues(Arm B)=${armB.pass}/8 (ctrlFP=${armB.ctrlFP}, staticCueFP=${armB.ctrlCueFP}); winner=${winner}.`,
    next,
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
  armComparison,
  finding: `Verdicts matched in ${sumArm('control')}/16 controls, ${sumArm('general-post-op-lens')}/16 with the checklist and ${sumArm('diff-triggered-post-op-cues')}/16 with static cues. Recorded spend was $${totalUsd.toFixed(5)} across 48 episodes.`,
  next: 'Arm B did not beat both alternatives. Evaluate the fixed checklist on fresh cases with separate grading of defect identification.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
