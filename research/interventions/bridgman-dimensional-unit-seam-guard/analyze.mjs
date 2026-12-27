import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials/multifile-dimensional-unit-seam-slice');
const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

const EXPECTED_PROVIDERS = {
  'deepseek/deepseek-v4.1-flash-1214': 'Pareto Inference',
  'mistralai/mistral-5-nano': 'Mistral',
  'tencent/hy4.1-flash': 'Tencent',
};

const obsPath = join(TRIAL_DIR, 'observations.json');
if (!existsSync(obsPath)) {
  console.log(`analyze.mjs: observations.json not yet generated (planHash=${planHash}).`);
  process.exit(0);
}

const obsDoc = JSON.parse(readFileSync(obsPath, 'utf8'));
assert.equal(obsDoc.planHash, planHash, 'observations.json planHash mismatch');
const rows = obsDoc.observations;
assert.equal(rows.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length);

for (const r of rows) {
  assert.ok(['P', 'F', 'I', 'C'].includes(r.mark), `Invalid mark ${r.mark}`);
  const expectedProv = EXPECTED_PROVIDERS[r.model];
  assert.ok(expectedProv, `Unexpected model ${r.model}`);
  assert.ok(Array.isArray(r.providers) && r.providers.length >= 1, `Missing provider attribution on ${r.model}`);
  for (const p of r.providers) {
    assert.equal(p, expectedProv, `Provider drift on ${r.model}: expected ${expectedProv}, got ${p}`);
  }
}

const armNames = Object.keys(plan.arms);
const scores = [];
for (const model of plan.models) {
  for (const arm of armNames) {
    const cellRows = plan.tasks.map((taskId) => {
      const found = rows.find((r) => r.model === model && r.arm === arm && r.task === taskId && r.repeat === 1);
      assert.ok(found, `Missing observation for ${model} / ${arm} / ${taskId}`);
      return found;
    });
    scores.push({
      model,
      arm,
      marks: cellRows.map((r) => r.mark).join(''),
      usd: Number(sumUsd(cellRows).toFixed(6)),
      elapsedMs: Math.round(cellRows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0)),
    });
  }
}

const provisionalResult = {
  planHash,
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  finding: 'Provisional summary prior to per-model active-control audit.',
  next: 'Audit per-model criteria and active-control non-dominance.',
  byModel: Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  ),
};

const comparisons = summarize(plan, provisionalResult);
const assessments = assessModels(plan, provisionalResult, comparisons);

const byModel = {};
let advances = 0;
let retires = 0;

for (const model of plan.models) {
  const assess = assessments.find((a) => a.model === model);
  const stockScore = scores.find((s) => s.model === model && s.arm === 'stock-edit-hook');
  const proseScore = scores.find((s) => s.model === model && s.arm === 'matched-trigger-dimensional-unit-prose');
  const sliceScore = scores.find((s) => s.model === model && s.arm === 'bridgman-dimensional-seam-slice');

  const stockPasses = stockScore.marks.split('P').length - 1;
  const prosePasses = proseScore.marks.split('P').length - 1;
  const slicePasses = sliceScore.marks.split('P').length - 1;

  const proseCpp = prosePasses > 0 ? proseScore.usd / prosePasses : Infinity;
  const sliceCpp = slicePasses > 0 ? sliceScore.usd / slicePasses : Infinity;
  const beatsOrCheaperThanProse =
    slicePasses > prosePasses || (slicePasses === prosePasses && sliceCpp <= proseCpp * 0.95);

  let decision = 'hold';
  if (assess.status === 'promising' && beatsOrCheaperThanProse) {
    decision = 'advance';
    advances++;
  } else if (slicePasses < stockPasses && stockPasses - slicePasses >= 2) {
    decision = 'retire';
    retires++;
  }

  const unitGrn = (arm) => rows.filter((r) => r.model === model && r.arm === arm && r.localUnitGreen).length;

  byModel[model] = {
    decision,
    finding: `Stock edit hook passed ${stockPasses}/10 ($${stockScore.usd.toFixed(4)}, local unit green ${unitGrn('stock-edit-hook')}/10), matched-trigger dimensional prose passed ${prosePasses}/10 ($${proseScore.usd.toFixed(4)}, local unit green ${unitGrn('matched-trigger-dimensional-unit-prose')}/10), and Bridgman dimensional seam slice passed ${slicePasses}/10 ($${sliceScore.usd.toFixed(4)}, local unit green ${unitGrn('bridgman-dimensional-seam-slice')}/10; gains=${assess.validGains}, losses=${assess.losses}).`,
    next:
      decision === 'advance'
        ? 'Graduate $0-LLM Bridgman dimensional-unit seam slicer into post-edit/write onToolResult in src/adapters/pi/pi-hooks.mjs:1596-1680 for this endpoint.'
        : decision === 'retire'
          ? 'Do not enable dimensional-unit seam slicing on this endpoint.'
          : assess.status !== 'promising'
            ? `Hold slicing because it missed the criteria against stock (${assess.reasons.join(', ')}). The valid gain count was ${assess.validGains}, with ${assess.losses} losses.`
            : prosePasses > slicePasses
              ? `Hold slicing because prose passed ${prosePasses}/${plan.tasks.length} and slicing passed ${slicePasses}/${plan.tasks.length}. Prose cost $${proseCpp.toFixed(6)} per pass and slicing cost $${sliceCpp.toFixed(6)} per pass.`
              : 'Hold slicing because it tied prose on passes without the required cost-per-pass reduction.',
  };
}

const totalStock = scores
  .filter((s) => s.arm === 'stock-edit-hook')
  .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
const totalProse = scores
  .filter((s) => s.arm === 'matched-trigger-dimensional-unit-prose')
  .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
const totalSlice = scores
  .filter((s) => s.arm === 'bridgman-dimensional-seam-slice')
  .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
const totalUsd = sumUsd(rows);

const finalResult = {
  planHash,
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  finding: `Across 30 paired 14-file dimensional scale-factor builds per arm (90 episodes, $${totalUsd.toFixed(4)} total across TIME, MONEY, RATE, and STORAGE seams), stock-edit-hook passed ${totalStock}/30, matched-trigger-dimensional-unit-prose passed ${totalProse}/30, and bridgman-dimensional-seam-slice passed ${totalSlice}/30 (${advances} advance, ${3 - advances - retires} hold, ${retires} retire).`,
  next:
    advances > 0
      ? 'Integrate $0-LLM Bridgman dimensional-unit seam slicing into post-edit/write onToolResult in src/adapters/pi/pi-hooks.mjs:1596-1680.'
      : retires === plan.models.length
        ? 'Retire dimensional-unit seam slicing across the tested low-cost cohort.'
        : 'Hold slice graduation; evaluate lightweight dimensional-conflict trigger dose where prose active control matched accuracy.',
  byModel,
};

summarize(plan, finalResult);
const resultPath = join(TRIAL_DIR, 'result.json');
if (!existsSync(resultPath) || process.argv.includes('--write')) {
  writeFileSync(resultPath, JSON.stringify(finalResult, null, 2) + '\n');
}

console.log(
  `analyze.mjs OK: stock=${totalStock}/30 | prose=${totalProse}/30 | slice=${totalSlice}/30 | spend=$${totalUsd.toFixed(4)} | decisions=${JSON.stringify(Object.fromEntries(Object.entries(byModel).map(([k, v]) => [k, v.decision])))}`,
);
