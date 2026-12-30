// Analyzer for Study 11 (`workspace-alias-and-driver-fallback-selection`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-workspace-alias');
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
      if (!m) throw new Error(`Missing Study 11 episode: ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.status).join('');
    const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
    scores.push({ model, arm, marks, usd, elapsedMs });

    const pass = rows.filter((r) => r.status === 'P').length;
    const wsRows = rows.filter((r) => r.kind === 'workspace_3hop_facade');
    const wsPass = wsRows.filter((r) => r.status === 'P').length;
    const sqliteSurfaced = wsRows.filter((r) => r.surfacedTargetSqlite).length;
    const ctrlRows = rows.filter((r) => r.kind === 'commander_fixture_control');
    const ctrlPass = ctrlRows.filter((r) => r.status === 'P').length;
    const fixtureLeaks = ctrlRows.filter((r) => r.fixtureLeaked).length;
    const turns = rows.reduce((s, r) => s + r.turnsUsed, 0);

    perArm[arm] = { pass, wsPass, sqliteSurfaced, ctrlPass, fixtureLeaks, turns, usd, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      workspace3HopPass: `${wsPass}/${wsRows.length}`,
      sqliteSurfaced: `${sqliteSurfaced}/${wsRows.length}`,
      fixtureControlsPass: `${ctrlPass}/${ctrlRows.length}`,
      fixtureLeaks,
      turns,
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
    finding: `${model}: stockDotOnly=${base.pass}/8 (ws3Hop=${base.wsPass}/6, sqliteSurfaced=${base.sqliteSurfaced}/6, fixLeaks=${base.fixtureLeaks}, turns=${base.turns}, $${base.usd.toFixed(5)}) vs workspaceAliasFacade=${prim.pass}/8 (ws3Hop=${prim.wsPass}/6, sqliteSurfaced=${prim.sqliteSurfaced}/6, fixLeaks=${prim.fixtureLeaks}, turns=${prim.turns}, $${prim.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate 3-hop local workspace alias resolution, 1-hop facade method ranking, env-failure local-driver fallback, and suffixed fixture exclusion into src/adapters/pi/rothermel-verify.mjs.'
      : 'Review workspace alias ranking and facade method extraction before graduating.',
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
  finding: `Study 11 Multi-Hop Workspace Alias & Driver Fallback Selection (32 episodes, $${totalUsd.toFixed(5)}): stockDotOnly=${sumArm('stock-dot-only-selector')}/16 vs workspaceAliasFacade=${sumArm('workspace-alias-facade-fallback-selector')}/16.`,
  next: 'Graduate 3-hop local workspace alias propagation + facade method call-site ranking + env-failure fallback into src/adapters/pi/rothermel-verify.mjs.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
