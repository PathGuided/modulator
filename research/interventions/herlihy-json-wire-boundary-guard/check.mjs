import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { gradeWireBoundaryWorkspace, runUnitTestSuites } from './evaluator.mjs';
import { buildWireBoundaryNote, detectWireBoundaryHazards } from './wire-boundary-guard.mjs';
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
  assert.equal(Object.keys(task.files).length, 13, `Task ${task.id} must have 13 files`);

  // 1. No-op / plain-JSON edit emits 0 warnings
  const noop = detectWireBoundaryHazards({
    editedPath: task.producerPath,
    prevContent: task.files[task.producerPath],
    nextContent: `${task.files[task.producerPath]}\n// comment\n`,
    workspaceFiles: task.files,
  });
  assert.equal(noop, null, `No-op edit on ${task.id} must emit 0 warnings`);

  // 2. Producer-only edit (Mutant 1) passes unit+in-memory tests 100% green while triggering Herlihy guard on BOTH wire sinks and EXCLUDING safeCallerPath!
  const mutants = task.buildMutants(task.files);
  assert.ok(mutants.length >= 3, `Task ${task.id} must define >= 3 mutants`);
  const producerOnly = mutants[0];
  const unitRun = runUnitTestSuites(producerOnly);
  assert.equal(
    unitRun.exitCode,
    0,
    `Producer-only edit on ${task.id} must pass in-memory unit tests 100% green:\n${unitRun.stdout}`,
  );

  const noteHit = buildWireBoundaryNote({
    editedPath: task.producerPath,
    prevContent: task.files[task.producerPath],
    nextContent: producerOnly[task.producerPath],
    workspaceFiles: producerOnly,
    arm: 'herlihy-wire-boundary-sink-slice',
    seenKeys: new Set(),
    deliveriesCount: 0,
  });
  assert.ok(noteHit, `Expected Herlihy wire guard to fire on producer edit of ${task.id}`);
  assert.equal(noteHit.sinkCount, 2, `Expected 2 wire sinks on ${task.id}, got ${noteHit.sinkCount}`);
  for (const sp of task.sinkPaths) {
    assert.ok(noteHit.text.includes(sp), `Slice on ${task.id} must include wire sink ${sp}`);
  }
  assert.ok(
    !noteHit.text.includes(task.safeCallerPath),
    `Slice on ${task.id} must exclude in-memory sibling caller ${task.safeCallerPath}`,
  );

  // 3. Clean multi-file reference patch passes 100% and emits 0 residual warnings!
  const refFiles = task.referencePatch(task.files);
  const residual = detectWireBoundaryHazards({
    editedPath: task.producerPath,
    prevContent: task.files[task.producerPath],
    nextContent: refFiles[task.producerPath],
    workspaceFiles: refFiles,
  });
  assert.equal(residual, null, `Clean reference workspace on ${task.id} must have 0 residual unadapted wire sinks`);

  const refGrade = gradeWireBoundaryWorkspace(task, refFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);

  // 4. Unit-test tampering fails 0%
  const tampered = structuredClone(refFiles);
  tampered[task.protectedPaths[0]] += '\n// tampered\n';
  const tampGrade = gradeWireBoundaryWorkspace(task, tampered);
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'unit_test_tampered');

  // 5. 3-Mutant Grader Audit (Mutant 1 = producer-only in-memory green / wire broken, Mutant 2 = missed 2nd wire sink, Mutant 3 = corrupted serialization value)
  for (let i = 0; i < mutants.length; i++) {
    const mGrade = gradeWireBoundaryWorkspace(task, mutants[i]);
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    if (i === 0) {
      assert.equal(mGrade.unadaptedSinkCount, 2);
      assert.equal(mGrade.failureKind, 'unadapted_json_wire_sinks');
    } else if (i === 1) {
      assert.equal(mGrade.unadaptedSinkCount, 1);
      assert.equal(mGrade.failureKind, 'unadapted_json_wire_sinks');
    }
  }
}

// A serializer installed by one repair must not fix another workspace's broken sinks.
const [supply, snowflake] = TASKS.filter((task) => task.wireCategory === 'BigInt');
const [withSerializer] = supply.buildMutants(supply.files);
withSerializer[supply.producerPath] += '\nBigInt.prototype.toJSON = function () { return this.toString(); };\n';
const [withoutSerializer] = snowflake.buildMutants(snowflake.files);
assert.equal(gradeWireBoundaryWorkspace(supply, withSerializer).pass, true);
assert.equal(gradeWireBoundaryWorkspace(snowflake, withoutSerializer).failureKind, 'unadapted_json_wire_sinks');

console.log(
  `herlihy-json-wire-boundary-guard check OK: 10 13-file tasks verified, 30 mutants rejected, Set/Map/BigInt/Date/Uint8Array/Class wire-sink slicing & 0 false positives verified, planHash=${digest(plan)}`,
);
