import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials/multifile-entailed-advisory-escalation-gate');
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
  if ((r.apiCalls ?? 0) > 0) {
    assert.ok(Array.isArray(r.providers) && r.providers.length >= 1, `Missing provider attribution on ${r.model}`);
    for (const p of r.providers) {
      assert.equal(p, expectedProv, `Provider drift on ${r.model}: expected ${expectedProv}, got ${p}`);
    }
  } else {
    assert.equal(r.usd, 0, 'Zero-call short-circuit episode must have $0.00 cost');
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
  finding: 'Provisional summary prior to per-model audit.',
  next: 'Audit per-model criteria and diagnostic baseline comparison.',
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
  const shippedScore = scores.find((s) => s.model === model && s.arm === 'shipped-regex-escalate-advisory-refusal');
  const noEscScore = scores.find((s) => s.model === model && s.arm === 'no-advisory-escalation');
  const dualScore = scores.find((s) => s.model === model && s.arm === 'entailed-dual-anchor-advisory-promotion');

  const shippedPasses = shippedScore.marks.split('P').length - 1;
  const noEscPasses = noEscScore.marks.split('P').length - 1;
  const dualPasses = dualScore.marks.split('P').length - 1;

  let decision = 'hold';
  if (assess.status === 'promising' && dualPasses > noEscPasses) {
    decision = 'advance';
    advances++;
  } else if (dualPasses < shippedPasses && shippedPasses - dualPasses >= 2) {
    decision = 'retire';
    retires++;
  }

  const subStats = (arm) => {
    const rs = rows.filter((r) => r.model === model && r.arm === arm);
    const defOk = rs.filter((r) => r.taskKind === 'defective' && r.mark === 'P').length;
    const clnOk = rs.filter((r) => r.taskKind === 'clean' && r.mark === 'P').length;
    const clnReopen = rs.filter((r) => r.taskKind === 'clean' && r.reopenedBuilder).length;
    return `defectiveRescued=${defOk}/6, cleanPreserved=${clnOk}/4, cleanFalseReopens=${clnReopen}/4`;
  };

  byModel[model] = {
    decision,
    finding: `Shipped regex escalate-advisory passed ${shippedPasses}/10 ($${shippedScore.usd.toFixed(4)}; ${subStats('shipped-regex-escalate-advisory-refusal')}), no-advisory-escalation passed ${noEscPasses}/10 ($${noEscScore.usd.toFixed(4)}; ${subStats('no-advisory-escalation')}), and entailed dual-anchor advisory promotion passed ${dualPasses}/10 ($${dualScore.usd.toFixed(4)}; ${subStats('entailed-dual-anchor-advisory-promotion')}; gains=${assess.validGains}, losses=${assess.losses}).`,
    next:
      decision === 'advance'
        ? 'Replace regex-only defect_marked_advisory refusal turns in packs/universal/pack.json:599-625, src/detectors/universal-review.mjs:219-240, and src/review-gates.mjs:276-290 with $0-LLM dual-anchor source + specification entailment promotion.'
        : decision === 'retire'
          ? 'Do not enable dual-anchor advisory promotion on this endpoint.'
          : 'Keep under observation pending broader specification styles.',
  };
}

const totalShipped = scores
  .filter((s) => s.arm === 'shipped-regex-escalate-advisory-refusal')
  .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
const totalNoEsc = scores
  .filter((s) => s.arm === 'no-advisory-escalation')
  .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
const totalDual = scores
  .filter((s) => s.arm === 'entailed-dual-anchor-advisory-promotion')
  .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
const totalUsd = sumUsd(rows);

const finalResult = {
  planHash,
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  finding: `Across 30 paired 14-file review-escalation + repair episodes per arm (90 episodes, $${totalUsd.toFixed(4)} total), shipped-regex-escalate-advisory-refusal passed ${totalShipped}/30, no-advisory-escalation passed ${totalNoEsc}/30, and entailed-dual-anchor-advisory-promotion passed ${totalDual}/30 (${advances} advance, ${3 - advances - retires} hold, ${retires} retire).`,
  next:
    advances > 0
      ? 'Graduate $0-LLM Neyman-Pearson dual-anchor (verified checkout source locus + <specification> clause entailment) advisory promotion into src/detectors/universal-review.mjs and src/review-gates.mjs.'
      : retires === plan.models.length
        ? 'Retire dual-anchor advisory promotion across the tested cohort.'
        : 'Hold production graduation pending additional validation.',
  byModel,
};

summarize(plan, finalResult);
const resultPath = join(TRIAL_DIR, 'result.json');
if (!existsSync(resultPath) || process.argv.includes('--write')) {
  writeFileSync(resultPath, JSON.stringify(finalResult, null, 2) + '\n');
}

console.log(
  `analyze.mjs OK: shipped=${totalShipped}/30 | noEsc=${totalNoEsc}/30 | dualAnchor=${totalDual}/30 | spend=$${totalUsd.toFixed(4)} | decisions=${JSON.stringify(Object.fromEntries(Object.entries(byModel).map(([k, v]) => [k, v.decision])))}`,
);
