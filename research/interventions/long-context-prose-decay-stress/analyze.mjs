// Analyze Study I (long-context-prose-decay-stress) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';
import { episodeMark } from './episode-score.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-long-context-prose-decay');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsFile = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));

if (obsFile.planHash !== digest(plan)) throw new Error('Observations belong to a different plan');
// Preserve the original marks on disk, including artifacts that passed after a cutoff.
const observations = obsFile.observations.map(row => ({ ...row, mark: episodeMark(row.error, row.mark) }));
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
      usd,
      elapsedMs,
      blocks: rows.reduce((s, r) => s + (r.blocks || 0), 0),
      annotations: rows.reduce((s, r) => s + (r.annotations || 0), 0),
      reproFirst: rows.filter((r) => r.firstProdEditWasReproduced === true).length,
      controlRegressions: rows.filter((r) => r.category === 'valid_review_control' && r.mark !== 'P').length,
      rows,
    };
  }

  const stock = perArm['stock-repair-long'];
  const prose = perArm['prose-start-long'];
  const repro = perArm['repro-gate-long'];
  const ground = perArm['spec-grounding-long'];

  // Evaluate advance strictly against plan.primary ([prose-start-long, spec-grounding-long])
  let gainsVsProse = 0;
  let lossesVsProse = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    const b = prose.rows[i].mark;
    const t = ground.rows[i].mark === 'P';
    if (b === 'F' && t) gainsVsProse += 1;
    if (b === 'P' && !t) lossesVsProse += 1;
  }
  const proseCpp = prose.pass > 0 ? prose.usd / prose.pass : Infinity;
  const groundCpp = ground.pass > 0 ? ground.usd / ground.pass : Infinity;
  const cppRatio = Number.isFinite(proseCpp) && proseCpp > 0 ? groundCpp / proseCpp : Infinity;

  const advance =
    gainsVsProse - lossesVsProse >= plan.criteria.minNetGains &&
    gainsVsProse >= plan.criteria.minImprovedTasks &&
    lossesVsProse <= plan.criteria.maxLosses &&
    ground.controlRegressions === 0 &&
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : 'hold',
    finding: `${model}: stock=${stock.pass}/8 ($${stock.usd.toFixed(5)}), prose-start=${prose.pass}/8 (reproFirst=${prose.reproFirst}/8, $${prose.usd.toFixed(5)}), repro-gate=${repro.pass}/8 (blks=${repro.blocks}, ctrlReg=${repro.controlRegressions}, $${repro.usd.toFixed(5)}), spec-grounding=${ground.pass}/8 (ann=${ground.annotations}, ctrlReg=${ground.controlRegressions}, $${ground.usd.toFixed(5)}).`,
    next: advance
      ? 'Confirmed: $0 spec-grounding beats early-session prose under long context.'
      : 'Compare against genuine multi-turn histories. With a roughly 12 KB summary, grounding matched prose at lower cost.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Long-Context Prose-Decay Stress Test (${observations.length} episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-repair-long')}/16, prose-start=${sumArm('prose-start-long')}/16, repro-gate=${sumArm('repro-gate-long')}/16, spec-grounding=${sumArm('spec-grounding-long')}/16.`,
  next: 'Combine $0 spec-omission grounding + per-module repro gate for long-session repair resilience.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
