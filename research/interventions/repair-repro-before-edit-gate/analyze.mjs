// Analyze Study D (repair-repro-before-edit-gate) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';
import { sessionMark } from './scoring.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-repro-before-edit');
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
      blocks: rows.reduce((s, r) => s + (r.blocks || 0), 0),
      failProbes: rows.reduce((s, r) => s + (r.failingProbes || 0), 0),
      reproFirstCount: rows.filter((r) => r.firstProdEditWasReproduced === true).length,
      controlRegressions: rows.filter((r) => r.category === 'valid_review_control' && r.mark !== 'P').length,
      rows,
    };
  }

  const base = perArm['stock-repair'];
  const prose = perArm['prose-repro-first'];
  const treat = perArm['repro-before-edit-gate'];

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
    finding: `${model}: stock=${base.pass}/8 (reproFirst=${base.reproFirstCount}/8, $${base.usd.toFixed(5)}), prose-repro=${prose.pass}/8 (reproFirst=${prose.reproFirstCount}/8, $${prose.usd.toFixed(5)}), repro-gate=${treat.pass}/8 (blocks=${treat.blocks}, failProbes=${treat.failProbes}, ctrlReg=${treat.controlRegressions}, $${treat.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate $0 per-module pre-edit reproduction gate into Modulator repair rounds.'
      : 'Compare pre-edit reproduction gate against prose + Study A snapshot arbitration.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const stockPass = scores.filter((s) => s.arm === 'stock-repair').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
const prosePass = scores.filter((s) => s.arm === 'prose-repro-first').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
const gatePass = scores.filter((s) => s.arm === 'repro-before-edit-gate').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded language-agnostic Pre-Edit Reproduction Gate study (${observations.length} episodes, $${totalUsd.toFixed(5)}): stock-repair=${stockPass}/16, prose-repro-first=${prosePass}/16, repro-before-edit-gate=${gatePass}/16.`,
  next: 'Evaluate combining $0 pre-edit reproduction gate with Study A pre-review snapshot arbitration.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
