// Analyze Study E (discovered-path-verification-radar) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';
import { sessionMark } from './scoring.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-discovered-path-radar');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsFile = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));

// Preserve the recorded workspace grades and score session outcomes separately.
const observations = obsFile.observations.map(row => ({ ...row, mark: sessionMark(row) }));
const scores = [];
const byModel = {};

for (const model of plan.models) {
  const perArm = {};
  for (const arm of Object.keys(plan.arms)) {
    const rows = plan.tasks.map((tid) => {
      const m = observations.find((r) => r.model === model && r.arm === arm && r.task === tid);
      if (!m) throw new Error(`Missing observation for ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.mark).join('');
    const usd = Number(rows.reduce((s, r) => s + r.usd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.elapsedMs, 0);
    scores.push({ model, arm, marks, usd, elapsedMs });
    perArm[arm] = {
      pass: rows.filter((r) => r.mark === 'P').length,
      total: rows.length,
      usd,
      cutoffs: rows.filter((r) => r.mark === 'C').length,
      holds: rows.reduce((s, r) => s + (r.holds || 0), 0),
      unverifiedSiblings: rows.reduce((s, r) => s + (r.unverifiedSiblingsAtEnd || 0), 0),
      controlRegressions: rows.filter((r) => r.category === 'single_package_control' && r.mark !== 'P').length,
      rows,
    };
  }

  const base = perArm['stock-build'];
  const prose = perArm['prose-broad-verification'];
  const treat = perArm['path-radar-hold'];

  let gains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    const b = base.rows[i].mark === 'P';
    const t = treat.rows[i].mark === 'P';
    if (base.rows[i].mark === 'F' && t) gains += 1;
    if (b && !t) losses += 1;
  }
  const baseCpp = base.pass > 0 ? base.usd / base.pass : Infinity;
  const treatCpp = treat.pass > 0 ? treat.usd / treat.pass : Infinity;
  const cppRatio = Number.isFinite(baseCpp) && baseCpp > 0 ? treatCpp / baseCpp : 1;

  const advance =
    gains - losses >= plan.criteria.minNetGains &&
    gains >= plan.criteria.minImprovedTasks &&
    losses <= plan.criteria.maxLosses &&
    treat.controlRegressions === 0 &&
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : 'hold',
    finding: `${model}: stock=${base.pass}/8 (unvSib=${base.unverifiedSiblings}, $${base.usd.toFixed(5)}), prose-broad=${prose.pass}/8 (holds=${prose.holds}, cutoffs=${prose.cutoffs}, $${prose.usd.toFixed(5)}), path-radar=${treat.pass}/8 (holds=${treat.holds}, cutoffs=${treat.cutoffs}, unvSib=${treat.unverifiedSiblings}, ctrlReg=${treat.controlRegressions}, $${treat.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate $0 discovered-path vs verified-scope radar into build-phase verification.'
      : 'Inspect turn cutoffs and repeat the comparison within the same budget.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const stockPass = scores.filter((s) => s.arm === 'stock-build').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
const prosePass = scores.filter((s) => s.arm === 'prose-broad-verification').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
const radarPass = scores.filter((s) => s.arm === 'path-radar-hold').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded language-agnostic Discovered-Path Verification Radar study (${observations.length} episodes, $${totalUsd.toFixed(5)}): stock-build=${stockPass}/16, prose-broad-verification=${prosePass}/16, path-radar-hold=${radarPass}/16.`,
  next: 'Combine $0 discovered-path verification radar with repetitive narrow-selector steering during build.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
