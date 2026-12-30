// Analyze Study G (review-spec-omission-grounding) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-spec-omission-grounding');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsFile = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));

const observations = obsFile.observations;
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
      elapsedMs,
      annotations: rows.reduce((s, r) => s + (r.annotations || 0), 0),
      controlAnnotations: rows.filter((r) => r.category === 'valid_review_control').reduce((s, r) => s + (r.annotations || 0), 0),
      controlRegressions: rows.filter((r) => r.category === 'valid_review_control' && r.mark !== 'P').length,
      rows,
    };
  }

  const base = perArm['stock-repair'];
  const prose = perArm['prose-verify-spec'];
  const treat = perArm['spec-omission-grounding'];

  let gains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    const b = base.rows[i].mark === 'P';
    const t = treat.rows[i].mark === 'P';
    if (!b && t) gains += 1;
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
    treat.controlAnnotations === 0 &&
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : 'hold',
    finding: `${model}: stock=${base.pass}/8 ($${base.usd.toFixed(5)}, ${(base.elapsedMs / 1000).toFixed(1)}s), prose=${prose.pass}/8 ($${prose.usd.toFixed(5)}, ${(prose.elapsedMs / 1000).toFixed(1)}s), spec-grounding=${treat.pass}/8 (ann=${treat.annotations}, ctrlAnn=${treat.controlAnnotations}, ctrlReg=${treat.controlRegressions}, $${treat.usd.toFixed(5)}, ${(treat.elapsedMs / 1000).toFixed(1)}s).`,
    next: advance
      ? 'Graduate $0 pre-delivery reviewer-finding spec-omission cross-check into review -> repair handoff.'
      : 'Evaluate on larger multi-document specs.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const stockPass = scores.filter((s) => s.arm === 'stock-repair').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
const prosePass = scores.filter((s) => s.arm === 'prose-verify-spec').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
const treatPass = scores.filter((s) => s.arm === 'spec-omission-grounding').reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded language-agnostic Pre-Delivery Reviewer Spec-Omission Grounding study (${observations.length} episodes, $${totalUsd.toFixed(5)}): stock-repair=${stockPass}/16, prose-verify-spec=${prosePass}/16, spec-omission-grounding=${treatPass}/16.`,
  next: 'Combine $0 pre-delivery spec-omission grounding with Study D pre-edit reproduction gate in repair.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
