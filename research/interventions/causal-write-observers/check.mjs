import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { observeCausalTransitions } from './causal-observer.mjs';
import {
  ARMS,
  TASKS,
  buildCausalPrompt,
  getTaskDiagnostics,
  gradeCausalSubmission,
  readTrialJson,
  runUnitTestSnippet,
} from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 delayed-observability tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id: ${task.id}`);
  seenIds.add(task.id);

  const ops = task.integrationScenario.operations;
  assert.equal(ops.length, 24, `${task.id}: expected 24-step integration scenario`);
  assert.ok(task.faultStep >= 3 && task.faultStep <= 7, `${task.id}: faultStep ${task.faultStep} must be in [3, 7]`);
  assert.ok(
    task.expectedDivergenceStep >= 11 && task.expectedDivergenceStep <= 18,
    `${task.id}: expectedDivergenceStep ${task.expectedDivergenceStep} must be in [11, 18]`
  );
  const nu = task.expectedDivergenceStep - task.faultStep;
  assert.ok(nu >= 6, `${task.id}: observability delay nu=${nu} must be >= 6`);

  const buggyLines = task.buggyCode.trim().split('\n').length;
  assert.ok(buggyLines >= 85 && buggyLines <= 170, `${task.id}: buggyCode line count ${buggyLines} outside [85, 170]`);

  // 1. Both oracleCode and buggyCode must pass the baseline unit tests.
  runUnitTestSnippet(task.oracleCode, task.fnName, task.unitTests);
  runUnitTestSnippet(task.buggyCode, task.fnName, task.unitTests);

  // 2. Oracle must pass all hidden scenarios with zero public residuals.
  const diag = getTaskDiagnostics(task.id);
  assert.equal(diag.oracleRun.firstResidual, null, `${task.id}: oracle triggered invariant violation`);
  const fencedOracle = '```js\n' + task.oracleCode + '\n```';
  const oracleGrade = gradeCausalSubmission(task.id, fencedOracle, false);
  assert.equal(oracleGrade.mark, 'P', `${task.id}: oracle failed grader (${JSON.stringify(oracleGrade)})`);

  // 3. Buggy code must maintain strictly zero public residual across steps 1..(t*-1),
  //    then fire firstResidual at step t* = expectedDivergenceStep.
  const fr = diag.buggyRun.firstResidual;
  assert.ok(fr !== null, `${task.id}: buggyCode did not violate any public invariant`);
  assert.equal(
    fr.step,
    task.expectedDivergenceStep,
    `${task.id}: expected firstResidual at step ${task.expectedDivergenceStep}, got ${fr.step}`
  );
  for (let s = 0; s < fr.step - 1; s++) {
    assert.equal(
      diag.buggyRun.trace[s].violations.length,
      0,
      `${task.id}: unexpected early public residual at step ${s + 1}`
    );
  }

  // 4. Generic Proxy causal write tracker must capture faultStep in priorWrites without oracle peeking!
  const priorSteps = fr.causalBackwardSlice.priorWrites.map(w => w.step);
  assert.ok(
    priorSteps.includes(task.faultStep),
    `${task.id}: Proxy causal backward slice [${priorSteps.join(', ')}] missed faultStep ${task.faultStep}`
  );
  assert.ok(
    priorSteps.length <= 18,
    `${task.id}: Proxy causal backward slice too verbose (${priorSteps.length} events)`
  );

  // 5. Buggy code and symptomatic step-t* patch must both be rejected by gradeCausalSubmission.
  const buggyGrade = gradeCausalSubmission(task.id, '```js\n' + task.buggyCode + '\n```', false);
  assert.equal(buggyGrade.mark, 'F', `${task.id}: buggyCode should score F`);

  const sympGrade = gradeCausalSubmission(task.id, '```js\n' + task.symptomaticPatchCode + '\n```', false);
  assert.equal(sympGrade.mark, 'F', `${task.id}: symptomatic step-t* patch must be rejected by hidden sequences`);
  assert.equal(
    sympGrade.failureKind,
    'symptomatic_or_partial_fix',
    `${task.id}: expected symptomatic_or_partial_fix classification, got ${sympGrade.failureKind}`
  );

  // 6. Verify prompt formatting for all 3 arms.
  for (const arm of ARMS) {
    const p = buildCausalPrompt(task.id, arm);
    assert.ok(p.includes(task.fnName));
    if (arm === 'terminal-error') {
      assert.ok(!p.includes('First Non-Zero Public Innovation Residual'));
      assert.ok(!p.includes('Proxy Causal Write Tracker'));
    } else if (arm === 'naive-first-residual') {
      assert.ok(p.includes(`step t* = ${task.expectedDivergenceStep}`));
      assert.ok(!p.includes('Proxy Causal Write Tracker'));
    } else if (arm === 'causal-write-residual') {
      assert.ok(p.includes(`step t* = ${task.expectedDivergenceStep}`));
      assert.ok(p.includes('Proxy Causal Write Tracker'));
      assert.ok(p.includes(`[step ${String(task.faultStep).padStart(2, '0')}]`));
    }
  }
}

// Direct unit test of standalone causal-observer Proxy mutation & untouchedOnRecord tracking
{
  const obs = observeCausalTransitions({
    code: TASKS[0].buggyCode,
    fnName: TASKS[0].fnName,
    initArgs: TASKS[0].initArgs,
    operations: TASKS[0].integrationScenario.operations,
    invariants: TASKS[0].invariants,
  });
  const faultEvent = obs.firstResidual.causalBackwardSlice.priorWrites.find(w => w.step === TASKS[0].faultStep);
  assert.ok(faultEvent, 'Expected faultStep event on task 0');
  assert.ok(faultEvent.untouchedFieldsOnRecord, 'Expected untouchedFieldsOnRecord on partial record mutation');
}

// Validate plan.json against registry rules; validate observations/result if present.
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));

const obsUrl = new URL('./trials/causal-slice/observations.json', import.meta.url);
const resUrl = new URL('./trials/causal-slice/result.json', import.meta.url);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const { analyze } = await import('./analyze.mjs');
  const expected = analyze(readTrialJson('observations'));
  assert.deepEqual(expected, readTrialJson('result'));
}

console.log(`causal-write-observers check passed (${TASKS.length} delayed-observability tasks, Proxy backward slices, and symptomatic traps verified).`);
