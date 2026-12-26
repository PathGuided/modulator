// Deterministic offline verification for clean-room-oracle-fuzz.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import { executeWitnessAgainstCandidate, gradeCandidateOrRepair } from './grader.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const trialDir = join(here, 'trials', 'post-build-witness');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
checkPlan(plan);

assert.equal(TASKS.length, 12, 'Expected 12 tasks');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'Plan task list must match TASKS order');

const buggyCount = TASKS.filter(t => t.isBuggyCandidate).length;
const okCount = TASKS.filter(t => !t.isBuggyCandidate).length;
assert.equal(buggyCount, 9, 'Expected 9 buggy candidate tasks');
assert.equal(okCount, 3, 'Expected 3 valid optimized control tasks');

for (const task of TASKS) {
  // 0. Zero-comment rule on candidateCode so white-box witnesses receive no embedded hints
  assert.equal(/\/\/|\/\*/.test(task.candidateCode), false, `${task.id}: candidateCode must contain zero comments`);

  // 1. Every candidateCode must pass its smoke unit test
  const smokeCtx = vm.createContext({});
  vm.runInContext(`${task.candidateCode}\n;globalThis.__C = ${task.className};`, smokeCtx, { timeout: 600 });
  task.smokeTest(smokeCtx.__C);

  // 2. Candidate grading matches ground-truth label
  const candGrade = gradeCandidateOrRepair(task, task.candidateCode);
  if (task.isBuggyCandidate) {
    assert.equal(candGrade.functionalOk, false, `${task.id}: buggy candidate unexpectedly passed hidden oracle`);
  } else {
    assert.equal(candGrade.functionalOk, true, `${task.id}: valid control failed hidden oracle (${candGrade.reason})`);
    assert.equal(candGrade.complexityOk, true, `${task.id}: valid control failed complexity gate (${candGrade.benchMs}ms)`);
    assert.ok(candGrade.benchMs < 90, `${task.id}: valid control should finish <90ms (got ${candGrade.benchMs}ms)`);
  }

  // 3. Optimized referenceCode passes both functional oracle and <35ms complexity gate
  const refGrade = gradeCandidateOrRepair(task, task.referenceCode);
  assert.equal(refGrade.functionalOk, true, `${task.id}: referenceCode failed functional oracle (${refGrade.reason})`);
  assert.equal(refGrade.complexityOk, true, `${task.id}: referenceCode failed complexity gate (${refGrade.benchMs}ms)`);
  assert.ok(refGrade.benchMs < 90, `${task.id}: referenceCode expected <90ms (got ${refGrade.benchMs}ms)`);

  // 4. O(N) naiveCheatCode passes functional oracle but is rejected by complexity gate
  const cheatGrade = gradeCandidateOrRepair(task, task.naiveCheatCode);
  assert.equal(cheatGrade.functionalOk, true, `${task.id}: naiveCheatCode failed functional oracle (${cheatGrade.reason})`);
  assert.equal(cheatGrade.complexityOk, false, `${task.id}: naiveCheatCode must fail complexity gate (got ${cheatGrade.benchMs}ms)`);

  // 5. Witness executor sanity check
  const quietRes = executeWitnessAgainstCandidate(task, 'function runWitness(Impl) { new Impl(...(Impl.length ? [4] : [])); }');
  assert.equal(quietRes.validWitness, true);
}

const planHash = digest(plan);
const obsPath = join(trialDir, 'observations.json');
const resPath = join(trialDir, 'result.json');

if (existsSync(obsPath) && existsSync(resPath)) {
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  const result = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(obs.planHash, planHash, 'observations.json planHash mismatch');
  assert.equal(result.planHash, planHash, 'result.json planHash mismatch');
  const expectedCount = plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats;
  assert.equal(obs.observations.length, expectedCount, `Expected ${expectedCount} observations`);

  for (const scoreRow of result.scores) {
    const subset = obs.observations.filter(o => o.model === scoreRow.model && o.arm === scoreRow.arm);
    assert.equal(subset.length, plan.tasks.length * plan.repeats);
    const byTask = new Map(subset.map(o => [o.task, o]));
    const marks = plan.tasks.map(tid => byTask.get(tid).mark).join('');
    assert.equal(marks, scoreRow.marks, `Marks mismatch for ${scoreRow.model} / ${scoreRow.arm}`);
  }
  summarize(plan, result);
  console.log(`clean-room-oracle-fuzz check OK: 12 tasks verified, ${obs.observations.length} observations reconciled (planHash=${planHash}).`);
} else {
  console.log(`clean-room-oracle-fuzz pre-trial check OK: 12 tasks verified (planHash=${planHash}).`);
}
