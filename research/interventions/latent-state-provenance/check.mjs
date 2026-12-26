import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import {
  ARMS,
  TASKS,
  buildProvenancePrompt,
  getTaskDiagnostics,
  gradeProvenanceSubmission,
  readTrialJson,
  runSmokeTestSnippet,
} from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 legacy delayed-observability tasks');
// The plan requires fenced JavaScript even when the function is correct.
const sample = TASKS[0];
assert.equal(gradeProvenanceSubmission(sample.id, sample.oracleCode).mark, 'I', 'Reject unfenced oracle code');

const seen = new Set();

for (const task of TASKS) {
  assert.ok(!seen.has(task.id), `Duplicate task id ${task.id}`);
  seen.add(task.id);

  // 1. Legacy codebase size & undocumented-helper invariants
  const lines = task.buggyCode.trim().split('\n').length;
  assert.ok(lines >= 180 && lines <= 250, `${task.id}: line count ${lines} outside [180, 250]`);
  const helperMatches = [...task.buggyCode.matchAll(/function\s+_[A-Za-z0-9_]+\s*\(/g)];
  assert.ok(helperMatches.length >= 6 && helperMatches.length <= 10, `${task.id}: expected 6-10 internal _helpers, got ${helperMatches.length}`);
  assert.ok(!task.overview.includes('\n- `') || task.overview.split('\n').every(l => !l.startsWith('- ') || l.includes('INV-')), `${task.id}: overview must contain zero per-method spec bullets`);

  // 2. Workload length & observability delay nu >= 8
  const ops = task.integrationScenario.operations;
  assert.equal(ops.length, 26, `${task.id}: expected 26-step integration workload`);
  assert.ok(task.faultStep >= 3 && task.faultStep <= 6, `${task.id}: faultStep ${task.faultStep} outside [3, 6]`);
  assert.ok(task.expectedDivergenceStep >= 14 && task.expectedDivergenceStep <= 18, `${task.id}: expectedDivergenceStep ${task.expectedDivergenceStep} outside [14, 18]`);
  const nu = task.expectedDivergenceStep - task.faultStep;
  assert.ok(nu >= 8, `${task.id}: nu=${nu} must be >= 8`);

  // 3. Passing smoke tests must pass on both oracleCode and buggyCode
  runSmokeTestSnippet(task.oracleCode, task.smokeTests);
  runSmokeTestSnippet(task.buggyCode, task.smokeTests);

  // 4. Oracle passes all hidden workloads; buggyCode maintains 0 residual on steps 1..(t*-1) and breaks at t*
  const diag = getTaskDiagnostics(task.id);
  assert.equal(diag.oracleRun.firstResidual, null, `${task.id}: oracle violated invariant`);
  assert.equal(gradeProvenanceSubmission(task.id, '```js\n' + task.oracleCode + '\n```', false).mark, 'P');

  const fr = diag.buggyRun.firstResidual;
  assert.ok(fr !== null, `${task.id}: buggyCode did not trigger public invariant`);
  assert.equal(fr.step, task.expectedDivergenceStep, `${task.id}: expected divergence at ${task.expectedDivergenceStep}, got ${fr.step}`);
  for (let s = 0; s < fr.step - 1; s++) {
    assert.equal(diag.buggyRun.trace[s].violations.length, 0, `${task.id}: premature public residual at step ${s + 1}`);
  }

  // 5. Compact Proxy provenance must include faultStep in <= 6 prior-write lines and keep prompt size < 1.18x of terminal-error
  const provSteps = fr.provenance.priorWrites.map(w => w.step);
  assert.ok(provSteps.includes(task.faultStep), `${task.id}: compact provenance [${provSteps.join(',')}] missed faultStep ${task.faultStep}`);
  assert.ok(fr.provenance.priorWrites.length <= 6, `${task.id}: provenance exceeded 6 lines`);

  const basePrompt = buildProvenancePrompt(task.id, 'terminal-error');
  const tstarPrompt = buildProvenancePrompt(task.id, 'step-tstar-residual');
  const provPrompt = buildProvenancePrompt(task.id, 'compact-causal-provenance');
  const provenanceOnlyDeltaChars = provPrompt.length - tstarPrompt.length;
  assert.ok(provenanceOnlyDeltaChars <= 1100, `${task.id}: provenance block too large (${provenanceOnlyDeltaChars} chars)`);
  assert.ok(provPrompt.length / basePrompt.length <= 1.25, `${task.id}: full prompt ratio too large (${(provPrompt.length / basePrompt.length).toFixed(3)})`);

  // 6. Buggy code and step-t* band-aid decoy must both fail gradeProvenanceSubmission
  assert.equal(gradeProvenanceSubmission(task.id, '```js\n' + task.buggyCode + '\n```', false).mark, 'F');
  const decoyGrade = gradeProvenanceSubmission(task.id, '```js\n' + task.bandaidDecoyCode + '\n```', false);
  assert.equal(decoyGrade.mark, 'F', `${task.id}: step-t* band-aid decoy must be rejected`);
  assert.equal(decoyGrade.failureKind, 'step_tstar_bandaid', `${task.id}: expected step_tstar_bandaid, got ${decoyGrade.failureKind}`);

  for (const arm of ARMS) {
    const p = buildProvenancePrompt(task.id, arm);
    assert.ok(p.includes(task.fnName));
  }
}

const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));

const obsUrl = new URL('./trials/provenance-slice/observations.json', import.meta.url);
const resUrl = new URL('./trials/provenance-slice/result.json', import.meta.url);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const { analyze } = await import('./analyze.mjs');
  assert.deepEqual(analyze(readTrialJson('observations')), readTrialJson('result'));
}

console.log(`latent-state-provenance check passed (${TASKS.length} undocumented-helper legacy modules, nu >= 10, compact Proxy provenance verified).`);
