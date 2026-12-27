// Deterministic offline verification for allen-half-open-sweep:
// 1. Verifies SHA-256 digests in plan.source against evaluator.mjs and tasks*.mjs.
// 2. Unit-tests VM 350ms infinite-loop timeout protection and caller-input immutability enforcement.
// 3. Verifies all 10 referenceCode implementations pass all 80 seeded cases per task (800 cases total).
// 4. Once executed, reconciles planHash, pinned single-provider attributions, USD receipts, and paired.score().
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { gradeIntervalSubmission } from './evaluator.mjs';
import { TASK_IDS, TASK_LIST, TASKS } from './tasks.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'temporal-interval-canonicalization');

const PINNED_PROVIDERS = {
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

for (const file of ['evaluator.mjs', 'tasks-part1.mjs', 'tasks-part2.mjs', 'tasks.mjs']) {
  const sha = createHash('sha256').update(readFileSync(join(HERE, file))).digest('hex');
  assert.ok(plan.source.includes(sha), `plan.source missing ${file} sha256 (${sha})`);
}
assert.deepStrictEqual(plan.tasks, TASK_IDS);

// 1. Unit-test infinite-loop VM timeout & input-mutation rejection.
{
  const t0 = TASKS['calendar-availability-blackout'];
  const inf = gradeIntervalSubmission(t0, 'function computeAvailableSlots() { while (true) {} }', false);
  assert.equal(inf.mark, 'F');
  assert.equal(inf.stage, 'timeout');

  const mut = gradeIntervalSubmission(
    t0,
    'function computeAvailableSlots(inp) { inp.availabilityHalfOpen.sort(); inp.minMeetingMin = -1; return {}; }',
    false,
  );
  assert.equal(mut.mark, 'F');
  assert.equal(mut.stage, 'mutation');
}

// 2. Verify all 10 reference solutions pass all 80 seeded cases and stubs/cutoffs fail.
for (const task of TASK_LIST) {
  const ref = gradeIntervalSubmission(task, task.referenceCode, false);
  assert.equal(ref.mark, 'P', `Reference failed on ${task.id}: ${ref.reason}`);
  assert.equal(gradeIntervalSubmission(task, `function ${task.fnName}() { return {}; }`, false).mark, 'F');
  assert.equal(gradeIntervalSubmission(task, 'const nope = 1;', false).mark, 'I');
  assert.equal(gradeIntervalSubmission(task, null, true).mark, 'C');
}

// 3. Reconcile observations.json + result.json once executed.
const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');
if (existsSync(obsPath) || existsSync(resPath)) {
  assert.ok(existsSync(obsPath) && existsSync(resPath), 'Expected both observations.json and result.json');
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  const result = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(obs.planHash, planHash, 'observations.json planHash mismatch');
  assert.equal(result.planHash, planHash, 'result.json planHash mismatch');
  assert.equal(
    obs.outcomes.length,
    plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats,
  );

  for (const row of obs.outcomes) {
    const expected = PINNED_PROVIDERS[row.model];
    assert.ok(expected, `Unexpected model ${row.model}`);
    assert.equal(row.call.model, row.model);
    assert.equal(row.call.pin, expected.pin);
    assert.equal(row.call.provider, expected.provider);
    assert.ok(Number.isFinite(row.usd) && row.usd >= 0);
    assert.ok(Math.abs(row.call.usd - row.usd) < 1e-9);
  }

  const rescored = score(plan, obs);
  assert.deepStrictEqual(result.scores, rescored.scores, 'result.scores mismatch with paired.score()');
  const comparisons = summarize(plan, result);
  const assessments = assessModels(plan, result, comparisons);
  assert.equal(assessments.length, plan.models.length);
  console.log(
    `allen-half-open-sweep check OK: planHash=${planHash.slice(0, 12)} tasks=${TASK_LIST.length} ` +
      `outcomes=${obs.outcomes.length} totalUsd=$${sumUsd(obs.outcomes).toFixed(4)}`,
  );
} else {
  console.log(
    `allen-half-open-sweep pre-dispatch check OK (status=planned): planHash=${planHash} tasks=${TASK_LIST.length}`,
  );
}
