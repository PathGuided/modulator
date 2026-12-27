import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-world-grounded-spec-ambiguity-settling');

const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) {
  throw new Error(`observations.json planHash (${obsDoc.planHash}) !== digest(plan) (${digest(plan)})`);
}

const rows = obsDoc.observations;
const arms = Object.keys(plan.arms);
const scores = [];
const telemetry = new Map();

for (const model of plan.models) {
  for (const arm of arms) {
    let marks = '';
    const cellRows = [];
    for (let repeat = 1; repeat <= plan.repeats; repeat++) {
      for (const task of plan.tasks) {
        const r = rows.find((x) => x.model === model && x.arm === arm && x.repeat === repeat && x.task === task);
        if (!r) throw new Error(`Missing observation: ${model} / ${arm} / r${repeat} / ${task}`);
        marks += r.mark;
        cellRows.push(r);
      }
    }
    const usd = Number(sumUsd(cellRows).toFixed(6));
    const elapsedMs = Math.round(cellRows.reduce((s, r) => s + r.elapsedMs, 0));
    scores.push({ model, arm, marks, usd, elapsedMs });
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      collisionsSurfaced: cellRows.reduce((s, r) => s + (r.collisionsSurfaced || 0), 0),
      totalCollisions: cellRows.length * 2,
      falseAlarms: cellRows.reduce((s, r) => s + (r.falseAlarms || 0), 0),
      usd,
      elapsedMs,
      meanTurns: cellRows.reduce((s, r) => s + r.turns, 0) / cellRows.length,
    });
  }
}

const provisional = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel: Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'provisional', next: 'provisional' }])
  ),
  finding: 'provisional',
  next: 'provisional',
};
const comparisons = summarize(plan, provisional);
const assessments = assessModels(plan, provisional, comparisons);

const byModel = {};
for (const model of plan.models) {
  const a = assessments.find((x) => x.model === model);
  const vacT = telemetry.get(`${model}::vacuum-spec-only-check`);
  const treeT = telemetry.get(`${model}::repo-filetree-spec-check`);
  const jzT = telemetry.get(`${model}::jackson-zave-contract-grounded-check`);

  let decision = 'hold';
  if (a.status === 'promising' && jzT.passes >= treeT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || jzT.passes < vacT.passes) {
    decision = 'retire';
  }

  const fmtCpp = (t) => (t.passes > 0 ? `$${(t.usd / t.passes).toFixed(5)}` : 'n/a');
  byModel[model] = {
    decision,
    finding: `vacuum-spec-only=${vacT.passes}/8 (W∩S collisions=${vacT.collisionsSurfaced}/16, settled falseAlarms=${vacT.falseAlarms}, ${fmtCpp(vacT)}/pass), repo-filetree=${treeT.passes}/8 (W∩S=${treeT.collisionsSurfaced}/16, falseAlarms=${treeT.falseAlarms}, ${fmtCpp(treeT)}/pass), jackson-zave-contracts=${jzT.passes}/8 (+${a.validGains}/-${a.losses} vs vacuum; W∩S=${jzT.collisionsSurfaced}/16, falseAlarms=${jzT.falseAlarms}, ${fmtCpp(jzT)}/pass).`,
    next:
      decision === 'advance'
        ? 'Wire extractRepositoryContracts into src/cli/check-spec.mjs buildAmbiguityPrompt (lines 74-88) whenever --cwd / target repo exists.'
        : decision === 'hold'
          ? 'Keep <repository_contracts> grounding optional via --repo <dir> in modulator check-spec pending larger holdout evaluation.'
          : 'Retain vacuum buildAmbiguityPrompt on this endpoint.',
  };
}

const totalSpend = sumUsd(scores);
const vacTotal = plan.models.reduce((s, m) => s + telemetry.get(`${m}::vacuum-spec-only-check`).passes, 0);
const treeTotal = plan.models.reduce((s, m) => s + telemetry.get(`${m}::repo-filetree-spec-check`).passes, 0);
const jzTotal = plan.models.reduce((s, m) => s + telemetry.get(`${m}::jackson-zave-contract-grounded-check`).passes, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 24 paired end-to-end check-spec + 12-file ESM build pipelines per arm (72 total, $${totalSpend.toFixed(5)} spend), vacuum-spec-only-check scored ${vacTotal}/24 (${((vacTotal / 24) * 100).toFixed(1)}%), repo-filetree-spec-check scored ${treeTotal}/24 (${((treeTotal / 24) * 100).toFixed(1)}%), and $0-LLM jackson-zave-contract-grounded-check scored ${jzTotal}/24 (${((jzTotal / 24) * 100).toFixed(1)}%).`,
  next: 'Pass a <=55-line $0-LLM <repository_contracts> slice into src/cli/check-spec.mjs buildAmbiguityPrompt (lines 74-88) so pre-build ambiguity checks suppress repo-settled conventions and surface W ∩ S spec-vs-codebase contract collisions.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Jackson-Zave Codebase-Grounded check-spec (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
