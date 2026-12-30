// Analyze Study 9 (binding-mode-context-variation-falsification) 3-arm A/B and write result.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-binding-mode-ab');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
checkPlan(plan);
const armNames = Object.keys(plan.arms);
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
  for (const arm of armNames) {
    const rows = plan.tasks.map((tid) => {
      const m = episodes.find((r) => r.model === model && r.arm === arm && r.task === tid);
      if (!m) throw new Error(`Missing episode for ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.status).join('');
    const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
    scores.push({ model, arm, marks, usd, elapsedMs });

    const pass = rows.filter((r) => r.status === 'P').length;
    const f0Pass = rows.filter((r) => r.f0Pass).length;
    const earlyBoundRows = rows.filter((r) => r.kind === 'early_bound_nested');
    const earlyBoundPass = earlyBoundRows.filter((r) => r.status === 'P').length;
    const dynRows = rows.filter((r) => r.kind === 'dynamic_two_parent');
    const dynPass = dynRows.filter((r) => r.status === 'P').length;
    const flatRows = rows.filter((r) => r.kind === 'flat_control');
    const flatPass = flatRows.filter((r) => r.status === 'P').length;
    const flatFalseTriggers = flatRows.filter((r) => r.notesDelivered > 0).length;
    const notesFired = rows.reduce((s, r) => s + r.notesDelivered, 0);
    const turns = rows.reduce((s, r) => s + r.turnsUsed, 0);
    const cutoffs = rows.filter((r) => r.status === 'C').length;

    perArm[arm] = {
      pass,
      f0Pass,
      earlyBoundPass,
      earlyBoundTotal: earlyBoundRows.length,
      dynPass,
      dynTotal: dynRows.length,
      flatPass,
      flatTotal: flatRows.length,
      flatFalseTriggers,
      notesFired,
      turns,
      cutoffs,
      usd,
      rows,
    };
    breakdown[model][arm] = {
      pass,
      total: rows.length,
      f0Pass,
      earlyBound: `${earlyBoundPass}/${earlyBoundRows.length}`,
      dynamicTwoParent: `${dynPass}/${dynRows.length}`,
      flatControls: `${flatPass}/${flatRows.length}`,
      flatFalseTriggers,
      notesFired,
      turns,
      cutoffs,
      usd,
    };
  }

  const base = perArm[plan.primary[0]];
  const prim = perArm[plan.primary[1]];
  const armA = perArm['arm-a-single-scenario-two-parent'];
  const armB = perArm['arm-b-single-scenario-plus-binding-mode'];

  let validGains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    const bm = base.rows[i].status;
    const pm = prim.rows[i].status;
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
    finding: `${model}: stock=${base.pass}/8 (earlyBound=${base.earlyBoundPass}/4, dyn=${base.dynPass}/2, flat=${base.flatPass}/2, turns=${base.turns}, $${base.usd.toFixed(5)}), armA-singleScenario=${armA.pass}/8 (earlyBound=${armA.earlyBoundPass}/4, dyn=${armA.dynPass}/2, notes=${armA.notesFired}, flatFP=${armA.flatFalseTriggers}, turns=${armA.turns}, $${armA.usd.toFixed(5)}), armB-plusBindingMode=${armB.pass}/8 (earlyBound=${armB.earlyBoundPass}/4, dyn=${armB.dynPass}/2, notes=${armB.notesFired}, flatFP=${armB.flatFalseTriggers}, turns=${armB.turns}, $${armB.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate single-scenario scoping + early-bound/static-binding variation cue into src/adapters/pi/context-variation-audit.mjs.'
      : 'Inspect Arm A vs Arm B coverage gaps before promoting binding-mode variation.',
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
  finding: `Blinded 3-Arm Binding-Mode Context-Variation Falsification study (48 episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-build')}/16, armA-singleScenario=${sumArm('arm-a-single-scenario-two-parent')}/16, armB-plusBindingMode=${sumArm('arm-b-single-scenario-plus-binding-mode')}/16.`,
  next: 'Promote single-scenario scoping (no cross-test pooling, no weak regex bypass) plus early-bound/static-binding vs dynamic variation cue into src/adapters/pi/context-variation-audit.mjs.',
};

summarize(plan, result);

const outPath = join(trialDir, 'result.json');
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
