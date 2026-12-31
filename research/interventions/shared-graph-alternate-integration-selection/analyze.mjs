// Analyzer for Study 16 (`shared-graph-alternate-integration-selection`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-shared-graph-selection');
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
      if (!m) throw new Error(`Missing Study 16 episode: ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.status).join('');
    const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
    const totalTurns = rows.reduce((s, r) => s + (r.turnsUsed || 0), 0);
    scores.push({ model, arm, marks, usd, elapsedMs });

    const pass = rows.filter((r) => r.status === 'P').length;
    const intRows = rows.filter((r) => r.kind === 'shared_core_integration');
    const opRows = rows.filter((r) => r.kind === 'opaque_issue_body_rescue');
    const ctrlRows = rows.filter((r) => r.kind === 'single_module_control');
    const ctrlPass = ctrlRows.filter((r) => r.status === 'P').length;
    const surfaced = rows.filter((r) => r.surfacedTarget).length;
    const slowLeaks = ctrlRows.filter((r) => r.leakedSlowControl).length;

    perArm[arm] = { pass, ctrlPass, ctrlReg: ctrlRows.length - ctrlPass, surfaced, slowLeaks, usd, totalTurns, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      sharedCoreIntegrationFixed: `${intRows.filter((r) => r.status === 'P').length}/${intRows.length}`,
      opaqueIssueRegressionFixed: `${opRows.filter((r) => r.status === 'P').length}/${opRows.length}`,
      targetsSurfaced: `${surfaced}/6`,
      singleModuleControlsPreserved: `${ctrlPass}/${ctrlRows.length}`,
      slowControlLeaks: slowLeaks,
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
    prim.slowLeaks === 0;

  byModel[model] = {
    decision: advance ? 'advance' : losses > 0 || prim.ctrlReg > 0 ? 'retire' : 'hold',
    finding: `${model}: stockUnitFirst=${base.pass}/8 (surfaced=${base.surfaced}/6, $${base.usd.toFixed(5)}, ${base.totalTurns}t) vs altIntAndOpaqueIssue=${prim.pass}/8 (surfaced=${prim.surfaced}/6, gains=${validGains}, losses=${losses}, slowLeaks=${prim.slowLeaks}, $${prim.usd.toFixed(5)}, ${prim.totalTurns}t).`,
    next: advance
      ? 'Graduate shared-core alternate-integration + search-hit slot reservation and opaque-issue body-signature rescue into Rothermel affected-test selection (within existing 8-file cap).'
      : 'Inspect missed selections or turn overhead before graduating on this profile.',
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
  finding: `Study 16 Shared-Core Alternate-Integration & Opaque-Issue Body-Signature Selection (32 episodes, $${totalUsd.toFixed(5)}): stockUnitFirst=${sumArm('stock-unit-first-selector')}/16 vs alternateIntegrationAndIssueBody=${sumArm('alternate-integration-and-issue-body')}/16.`,
  next: 'Graduate shared-core integration/alternate-subsystem slot reservation and opaque issue-file body-signature scoring within the existing 8-file cap.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
