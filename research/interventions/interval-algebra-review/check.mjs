// Deterministic offline verification for interval-algebra-review:
// 1. Verifies every case's recorded truth against executing the reference oracle and the case
//    implementation on the case input (24 cases, 8 interval families, clean + two single mutants).
// 2. Verifies the 3 arm prompts differ, share the trace+JSON format, and checklists are
//    word-length matched within 10%.
// 3. Verifies plan.json, observations.json and result.json against research/trials/registry.mjs
//    and research/trials/paired.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { CASES, CASE_BY_ID, CASE_IDS, TASK_IDS, compileSolve, oracleSource } from './cases.mjs';
import { TASKS, TASK_BY_ID } from './tasks.mjs';
import { ARM_BLOCK_WORDS, TRACE_FORMAT, buildReviewPrompt } from './prompts.mjs';
import { analyze } from './analyze.mjs';

export const TRIAL_ID = 'interval-localization-pair';
const trialDir = new URL(`./trials/${TRIAL_ID}/`, import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, CASE_IDS);
assert.equal(plan.tasks.length, 24);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

// 1. Case truth verification
assert.equal(CASES.length, 24);
assert.equal(new Set(CASE_IDS).size, 24);
assert.equal(TASK_IDS.length, 8);

function firstDiff(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return i;
  }
  return -1;
}

for (const taskId of TASK_IDS) {
  const clean = CASE_BY_ID.get(`${taskId}-clean`);
  const bugs = [CASE_BY_ID.get(`${taskId}-bug1`), CASE_BY_ID.get(`${taskId}-bug2`)];
  assert.ok(clean && bugs.every(Boolean), `Missing clean/bug cases for ${taskId}`);
  const reference = oracleSource(TASK_BY_ID.get(taskId));
  assert.equal(clean.code, reference, `Clean code mismatch for ${taskId}`);
  assert.equal(clean.truth.verdict, 'PASS');
  assert.equal(clean.truth.firstMismatchIndex, null);
  const refFn = compileSolve(clean.code);
  const cleanOut = refFn(structuredClone(clean.input));
  assert.ok(Array.isArray(cleanOut) && cleanOut.length > 0);

  for (const bug of bugs) {
    assert.equal(bug.truth.verdict, 'BUG');
    assert.ok(Number.isInteger(bug.truth.firstMismatchIndex) && bug.truth.firstMismatchIndex >= 0);
    const bugOut = compileSolve(bug.code)(structuredClone(bug.input));
    const refOnBug = refFn(structuredClone(bug.input));
    const diff = firstDiff(refOnBug, bugOut);
    assert.equal(diff, bug.truth.firstMismatchIndex, `Truth index mismatch for ${bug.id}`);
    assert.ok(diff >= 0, `Bug case did not diverge for ${bug.id}`);
  }
}

// 2. Prompt checks
assert.notEqual(ARM_BLOCK_WORDS['spec-trace-checklist'], ARM_BLOCK_WORDS['interval-algebra-review']);
const ratio = ARM_BLOCK_WORDS['interval-algebra-review'] / ARM_BLOCK_WORDS['spec-trace-checklist'];
assert.ok(ratio > 0.9 && ratio < 1.1, `Checklist word ratio out of range: ${ratio}`);
for (const c of CASES) {
  const pDirect = buildReviewPrompt(c, 'direct-trace');
  const pCheck = buildReviewPrompt(c, 'spec-trace-checklist');
  const pControl = buildReviewPrompt(c, 'interval-algebra-review');
  assert.notEqual(pDirect, pCheck);
  assert.notEqual(pCheck, pControl);
  assert.ok(pDirect.includes(TRACE_FORMAT));
  assert.ok(pCheck.includes(TRACE_FORMAT));
  assert.ok(pControl.includes(TRACE_FORMAT));
}

// 3. Observations and result (once present)
const observationsPath = new URL('observations.json', trialDir);
if (existsSync(observationsPath)) {
  const log = JSON.parse(readFileSync(observationsPath, 'utf8'));
  assert.equal(log.planHash, planHash);
  assert.equal(log.outcomes.length, jobs.length);
  const card = score(plan, log);
  assert.equal(card.planHash, planHash);
  const resultPath = new URL('result.json', trialDir);
  if (existsSync(resultPath)) {
    const expected = analyze(log);
    assert.deepEqual(JSON.parse(readFileSync(resultPath, 'utf8')), expected);
  }
}

console.log(`interval-algebra-review check passed (${CASES.length} cases, ${jobs.length} planned cells, block words ${JSON.stringify(ARM_BLOCK_WORDS)})`);
