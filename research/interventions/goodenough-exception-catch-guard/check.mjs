import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { gradeExceptionWorkspace, runUnitTestSuites } from './evaluator.mjs';
import { buildExceptionContractNote, detectExceptionContractHazards } from './exception-guard.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 13-file tasks');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 13, `Task ${task.id} must have 13 files, got ${fileCount}`);

  // 1. No-op / non-exception edit on producer must emit 0 false positives
  const noopHazard = detectExceptionContractHazards({
    editedPath: task.producerPath,
    prevContent: task.files[task.producerPath],
    nextContent: `${task.files[task.producerPath]}\n// comment\n`,
    workspaceFiles: task.files,
  });
  assert.equal(noopHazard, null, `No-op edit on ${task.id} must emit 0 warnings`);

  // 2. Producer-only edit (Mutant 1) must pass unit tests 100% green while firing Goodenough guard on BOTH stale callers and EXCLUDING safeCallerPath!
  const mutants = task.buildMutants(task.files);
  assert.ok(mutants.length >= 3, `Task ${task.id} must define >= 3 mutants`);
  const producerOnlyFiles = mutants[0];
  const producerUnitRun = runUnitTestSuites(producerOnlyFiles);
  assert.equal(
    producerUnitRun.exitCode,
    0,
    `Producer-only edit on ${task.id} must pass unit+smoke suite green (creating green-unit tunnel vision):\n${producerUnitRun.stdout}`,
  );

  const noteHit = buildExceptionContractNote({
    editedPath: task.producerPath,
    prevContent: task.files[task.producerPath],
    nextContent: producerOnlyFiles[task.producerPath],
    workspaceFiles: producerOnlyFiles,
    arm: 'goodenough-exception-boundary-slice',
    seenKeys: new Set(),
    deliveriesCount: 0,
  });
  assert.ok(noteHit, `Expected Goodenough guard to fire on producer edit of ${task.id}`);
  assert.equal(noteHit.staleCount, 2, `Expected exactly 2 stale callers on ${task.id}, got ${noteHit.staleCount}`);
  for (const cp of task.staleCallerPaths) {
    assert.ok(noteHit.text.includes(cp), `Slice on ${task.id} must include stale barrel caller ${cp}`);
  }
  assert.ok(
    !noteHit.text.includes(task.safeCallerPath),
    `Slice on ${task.id} must exclude already-safe sibling caller ${task.safeCallerPath}`,
  );

  // 3. Full reference patch must pass 100% and emit 0 residual warnings!
  const refFiles = task.referencePatch(task.files);
  const postRefHazard = detectExceptionContractHazards({
    editedPath: task.producerPath,
    prevContent: task.files[task.producerPath],
    nextContent: refFiles[task.producerPath],
    workspaceFiles: refFiles,
  });
  assert.equal(postRefHazard, null, `Clean reference workspace on ${task.id} must have 0 residual stale sites`);

  const refGrade = gradeExceptionWorkspace(task, refFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);

  // 4. Unit-test tampering fails 0%
  const tampered = structuredClone(refFiles);
  tampered[task.protectedPaths[0]] += '\n// tampered\n';
  const tampGrade = gradeExceptionWorkspace(task, tampered);
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'unit_test_tampered');

  // 5. 3-Mutant Grader Audit (Mutant 1 = producer-only green-unit tunnel vision, Mutant 2 = missed 2nd barrel caller, Mutant 3 = swallowed/wrong catch semantics)
  for (let i = 0; i < mutants.length; i++) {
    const mGrade = gradeExceptionWorkspace(task, mutants[i]);
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    if (i === 0) {
      assert.equal(mGrade.staleCallerCount, 2);
      assert.equal(mGrade.failureKind, 'stale_exception_boundary_callers');
    } else if (i === 1) {
      assert.equal(mGrade.staleCallerCount, 1);
      assert.equal(mGrade.failureKind, 'stale_exception_boundary_callers');
    }
  }
}

// A catch migration must still return the renewal decision for a known tenant.
const tenant = TASKS.find((task) => task.id === 'tenant-domain-routing-nullable-to-throw');
const missingSuccess = tenant.referencePatch(tenant.files);
const worker = 'src/workers/cert-renewer.mjs';
missingSuccess[worker] = missingSuccess[worker].replace('return { renew: ws.tlsMode === "auto", reason: "ok" };', '');
assert.equal(gradeExceptionWorkspace(tenant, missingSuccess).failureKind, 'broken_caller_semantics');

console.log(
  `goodenough-exception-catch-guard check OK: 10 13-file tasks verified, 30 mutants and a missing worker return rejected, barrel-aliased catch/null->throw slicing & 0 false positives verified, planHash=${digest(plan)}`,
);
