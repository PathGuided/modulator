// Analyzer for Study 12 (`guarded-read-and-peer-consumer-expansion`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-peer-consumer-expansion');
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
      if (!m) throw new Error(`Missing Study 12 episode: ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.status).join('');
    const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
    scores.push({ model, arm, marks, usd, elapsedMs });

    const pass = rows.filter((r) => r.status === 'P').length;
    const peerRows = rows.filter((r) => r.kind === 'peer_entrypoint_bug');
    const peerPass = peerRows.filter((r) => r.status === 'P').length;
    const ubiqRows = rows.filter((r) => r.kind === 'ubiquity_suppressed_control');
    const ubiqPass = ubiqRows.filter((r) => r.status === 'P').length;
    const ubiqSuppressed = ubiqRows.every((r) => !r.peerExpanded);
    const rawRows = rows.filter((r) => r.kind === 'raw_by_spec_control');
    const rawPass = rawRows.filter((r) => r.status === 'P').length;
    const turns = rows.reduce((s, r) => s + r.turnsUsed, 0);

    perArm[arm] = { pass, peerPass, ubiqPass, ubiqSuppressed, rawPass, turns, usd, rows };
    breakdown[model][arm] = {
      pass: `${pass}/8`,
      peerEntrypointPass: `${peerPass}/${peerRows.length}`,
      ubiquityControlPass: `${ubiqPass}/${ubiqRows.length}`,
      ubiquitySuppressed: ubiqSuppressed,
      rawBySpecPreserved: `${rawPass}/${rawRows.length}`,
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
    finding: `${model}: stockFinding=${base.pass}/8 (peerBugs=${base.peerPass}/6, ubiqCtrl=${base.ubiqPass}/1, rawCtrl=${base.rawPass}/1, turns=${base.turns}, $${base.usd.toFixed(5)}) vs peerExpanded=${prim.pass}/8 (peerBugs=${prim.peerPass}/6, ubiqCtrl=${prim.ubiqPass}/1, rawCtrl=${prim.rawPass}/1, turns=${prim.turns}, $${prim.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate Shape 4 guarded-read detection + post-review peer-reader expansion (1..4 peers, >8 ubiquity cap) for this profile.'
      : 'Keep profile gated until post-review peer expansion clears net-gain threshold without regressions.',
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
  finding: `Study 12 Guarded-Read & Post-Review Peer-Reader Expansion (32 episodes, Go+JS, $${totalUsd.toFixed(5)}): stockFinding=${sumArm('stock-review-finding')}/16 vs peerExpanded=${sumArm('peer-reader-expanded-finding')}/16.`,
  next: 'Graduate Shape 4 guarded-read migration + $0 post-review peer-reader expansion (with >8 ubiquity cap) into representation-consumer-sweep.mjs and isolated-review.mjs.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
