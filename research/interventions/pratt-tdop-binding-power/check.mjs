import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  buildPrattPrompt,
  gradePrattSubmission,
  readTrialJson,
} from './tasks.mjs';

// 1. Verify VM infinite-loop timeout guard
{
  const t0 = TASKS[0];
  const hangCode = `class ${t0.className} { constructor() { while (true) {} } }`;
  const hangGrade = gradePrattSubmission(t0, hangCode, false);
  assert.equal(hangGrade.pass, false);
  assert.equal(hangGrade.mark, 'F');
  assert.equal(hangGrade.failureKind, 'infinite_loop_or_timeout');
}

// 2. Verify all 10 prospective multi-tier DSL parser tasks (4 gates each)
assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against all 4 scratch calibration tasks
  assert.ok(
    !/cal-al1|DiceFormulaCompiler|TensorExprParser|AlertRuleExprParser|FunctionalPipeParser/i.test(
      task.id + task.className,
    ),
    `Calibration leak on ${task.id}`,
  );

  const oracleGrade = gradePrattSubmission(task, task.oracleSource, false);
  assert.equal(oracleGrade.pass, true, `${task.id}: oracleSource failed: ${oracleGrade.detail}`);
  assert.equal(oracleGrade.mark, 'P');
  assert.equal(oracleGrade.gatesPassed, 4);

  const decoyGrade = gradePrattSubmission(task, task.naiveDecoySource, false);
  assert.equal(decoyGrade.pass, false, `${task.id}: naiveDecoySource unexpectedly passed!`);
  assert.equal(decoyGrade.mark, 'F');

  for (const arm of ['direct', 'precedence-associativity-advice', 'pratt-asymmetric-bp-loop']) {
    const prompt = buildPrattPrompt(task, arm);
    assert.ok(prompt.includes(task.className));
    assert.ok(!prompt.includes('oracleSource'));
  }

  console.log(
    `[check] ${task.id.padEnd(36)} class=${task.className.padEnd(28)} oracle=4/4 gates | decoy caught at gate ${decoyGrade.gatesPassed + 1}/4 (${decoyGrade.failureKind})`,
  );
}

// 3. Validate plan.json and trial directory integrity via registry studies()
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'pratt-tdop-binding-power/operator-precedence-and-associativity-parsing',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `pratt-tdop-binding-power check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
