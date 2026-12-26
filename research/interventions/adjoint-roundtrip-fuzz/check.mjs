// Deterministic offline verification for adjoint-roundtrip-fuzz.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import { gradeDualModule, runFinishGate } from './grader.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const trialDir = join(here, 'trials', 'dual-codecs');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
checkPlan(plan);

assert.equal(TASKS.length, 10, 'Expected 10 dual-operation tasks');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'Plan task list must match TASKS order');

for (const task of TASKS) {
  const refRes = gradeDualModule(task, task.referenceCode);
  assert.equal(refRes.ok, true, `${task.id}: referenceCode failed hidden verifier (${refRes.reason})`);

  // Verify finish gate accepts valid runTests(mod) and rejects throwing runTests(mod)
  const okGate = runFinishGate(`${task.referenceCode}\nfunction runTests(mod) { if (!mod) throw new Error('missing'); }`, task.exportsList);
  assert.equal(okGate.gateOk, true, `${task.id}: expected finish gate pass on valid module`);

  const failGate = runFinishGate(`${task.referenceCode}\nfunction runTests() { throw new Error('boom'); }`, task.exportsList);
  assert.equal(failGate.gateOk, false, `${task.id}: expected finish gate failure when runTests throws`);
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
  console.log(`adjoint-roundtrip-fuzz check OK: 10 tasks verified, ${obs.observations.length} observations reconciled (planHash=${planHash}).`);
} else {
  console.log(`adjoint-roundtrip-fuzz pre-trial check OK: 10 tasks verified (planHash=${planHash}).`);
}
