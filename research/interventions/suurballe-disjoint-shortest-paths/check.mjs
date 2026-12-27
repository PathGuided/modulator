import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  ADVICE_ADDENDUM,
  SUURBALLE_ADDENDUM,
  TASKS,
  TRIAL_DIR,
  buildSuurballePrompt,
  gradeSuurballeSubmission,
  readTrialJson,
} from './tasks.mjs';

// 1. Verify Single-Invariant word-count bounds & VM infinite-loop guard
{
  const advWords = ADVICE_ADDENDUM.trim().split(/\s+/).length;
  const priWords = SUURBALLE_ADDENDUM.trim().split(/\s+/).length;
  assert.ok(advWords <= 45, `Expected concise 1-sentence advice addendum, got ${advWords} words`);
  assert.ok(priWords <= 190, `Expected <= 190-word primary invariant, got ${priWords} words`);
  assert.ok(!/\[\w+\]\+\+/.test(SUURBALLE_ADDENDUM), 'Avoid arr[k]++ shorthand in prompt addendum');

  const t0 = TASKS[0];
  const hangCode = `class ${t0.className} { constructor() { while (true) {} } }`;
  const hangGrade = gradeSuurballeSubmission(t0, hangCode, false);
  assert.equal(hangGrade.pass, false);
  assert.equal(hangGrade.mark, 'F');
  assert.equal(hangGrade.failureKind, 'infinite_loop_or_timeout');
}

// 2. Verify all 10 prospective Suurballe tasks (4 gates each)
assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against scratch calibration tasks
  assert.ok(
    !/cal-au1|SubseaCablePairPlanner|SatelliteRelayDisjointRouter/i.test(task.id + task.className),
    `Calibration leak on ${task.id}`,
  );

  const oracleGrade = gradeSuurballeSubmission(task, task.oracleSource, false);
  assert.equal(oracleGrade.pass, true, `${task.id}: oracleSource failed: ${oracleGrade.detail}`);
  assert.equal(oracleGrade.mark, 'P');
  assert.equal(oracleGrade.gatesPassed, 4);

  const decoyGrade = gradeSuurballeSubmission(task, task.naiveDecoySource, false);
  assert.equal(decoyGrade.pass, false, `${task.id}: Greedy decoy unexpectedly passed!`);
  assert.equal(decoyGrade.mark, 'F');
  assert.equal(
    decoyGrade.failureKind,
    'greedy_bridge_trap_false_unreachability',
    `${task.id}: expected Greedy decoy to pass Gate 1 and trip Gate 2 bridge trap, got ${decoyGrade.detail}`,
  );

  for (const arm of [
    'direct',
    'disjoint-backup-routing-advice',
    'suurballe-reduced-cost-augmentation',
  ]) {
    const prompt = buildSuurballePrompt(task, arm);
    assert.ok(prompt.includes(task.className));
    assert.ok(!prompt.includes('oracleSource'));
  }

  console.log(
    `[check] ${task.id.padEnd(40)} class=${task.className.padEnd(30)} oracle=4/4 | greedy decoy caught at gate ${decoyGrade.gatesPassed + 1}/4 (${decoyGrade.failureKind})`,
  );
}

// 3. Validate plan.json and trial directory integrity via registry studies()
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'suurballe-disjoint-shortest-paths/reduced-cost-survivable-disjoint-routing',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `suurballe-disjoint-shortest-paths check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
