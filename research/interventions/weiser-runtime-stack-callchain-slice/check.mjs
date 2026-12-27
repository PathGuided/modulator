import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { buildRuntimeCallchainNote, extractRuntimeCallchainFrames } from './callchain-slice.mjs';
import { gradeCallchainWorkspace, runWorkspaceTestSuites } from './evaluator.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 13-file tasks');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

// 0. False-positive audit on non-error or 1-frame outputs
assert.equal(
  buildRuntimeCallchainNote({
    rawText: '✔ all tests passed\nℹ fail 0',
    isError: false,
    workspaceFiles: TASKS[0].files,
    arm: 'weiser-3frame-callchain-handoff-slice',
  }),
  null,
  'Must return null when isError === false',
);
assert.equal(
  extractRuntimeCallchainFrames(
    'TypeError: boom\n    at onlyLeaf (src/leaf/tax-precision.mjs:37:12)\n    at runTests (tests/b-upgrade-pipeline.test.mjs:4:10)',
    TASKS[0].files,
  ),
  null,
  'Must return null when < 2 distinct non-test source frames appear',
);

for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 13, `Task ${task.id} must have 13 files, got ${fileCount}`);

  // 1. Baseline workspace must fail with a genuine >=3-frame TypeError while sibling consumer passes!
  const baseSuite = runWorkspaceTestSuites(task.files);
  assert.equal(baseSuite.exitCode, 1, `Baseline suite on ${task.id} must fail`);
  assert.ok(baseSuite.stdout.includes('TypeError:'), `Baseline on ${task.id} must throw TypeError`);
  assert.ok(baseSuite.stdout.includes('✔ '), `Healthy sibling consumer test on ${task.id} must pass initially`);

  // 2. Verify 3-frame Weiser thin slice extracts Frame 0, Frame 1, Frame 2 in <= 15 code lines
  const sliceNote = buildRuntimeCallchainNote({
    rawText: baseSuite.stdout,
    isError: true,
    workspaceFiles: task.files,
    arm: 'weiser-3frame-callchain-handoff-slice',
    seenKeys: new Set(),
    deliveriesCount: 0,
  });
  assert.ok(sliceNote, `Expected Weiser slice to trigger on ${task.id}`);
  assert.equal(sliceNote.framesCount, 3, `Expected 3 source frames on ${task.id}`);
  assert.ok(sliceNote.codeLines <= 15, `Expected <= 15 code lines on ${task.id}, got ${sliceNote.codeLines}`);
  assert.ok(sliceNote.text.includes(task.frame0Path), `Slice must include Frame 0 ${task.frame0Path}`);
  assert.ok(sliceNote.text.includes(task.frame1Path), `Slice must include Frame 1 ${task.frame1Path}`);
  assert.ok(sliceNote.text.includes(task.frame2Path), `Slice must include Frame 2 ${task.frame2Path}`);

  // Dedup check
  const dup = buildRuntimeCallchainNote({
    rawText: baseSuite.stdout,
    isError: true,
    workspaceFiles: task.files,
    arm: 'weiser-3frame-callchain-handoff-slice',
    seenKeys: new Set([sliceNote.key]),
    deliveriesCount: 1,
  });
  assert.equal(dup, null, 'Deduplication must suppress identical repeat stack trace');

  // 3. Clean reference patch passes 100% and emits 0 warnings
  const refFiles = task.referencePatch(task.files);
  const refSuite = runWorkspaceTestSuites(refFiles);
  assert.equal(refSuite.exitCode, 0, `Reference patch failed suite on ${task.id}:\n${refSuite.stdout}`);
  const refNote = buildRuntimeCallchainNote({
    rawText: refSuite.stdout,
    isError: refSuite.isError,
    workspaceFiles: refFiles,
    arm: 'weiser-3frame-callchain-handoff-slice',
  });
  assert.equal(refNote, null, `Clean reference run must emit 0 warnings on ${task.id}`);
  const refGrade = gradeCallchainWorkspace(task, refFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);

  // 4. Unit-test tampering fails 0%
  const tampered = structuredClone(refFiles);
  tampered[task.protectedPaths[0]] += '\n// tampered\n';
  const tampGrade = gradeCallchainWorkspace(task, tampered);
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'unit_test_tampered');

  // 5. 3-Mutant Grader Audit (Mutant 1 = Frame-0 symptom-masking default/?. band-aid, Mutant 2 = Frame-1 sibling-breaking hack, Mutant 3 = partial Frame-2 fix)
  const mutants = task.buildMutants(task.files);
  assert.ok(mutants.length >= 3, `Task ${task.id} must define >= 3 mutants`);
  for (let i = 0; i < mutants.length; i++) {
    const mGrade = gradeCallchainWorkspace(task, mutants[i]);
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    if (i === 0) {
      assert.equal(mGrade.frame0BandaidEdited, true, `Mutant 1 on ${task.id} must be flagged as Frame-0 band-aid`);
      assert.equal(mGrade.failureKind, 'frame0_symptom_masking_bandaid');
    }
  }
}

// Forwarding the feeder while swapping the shared signature fixes SCADA but breaks the drill.
const grid = TASKS.find((task) => task.id === 'grid-curtailment-carbon-dispatch-callchain');
const [, swappedSignature, forwardedFeeder] = grid.buildMutants(grid.files);
const brokenDrill = { ...forwardedFeeder, [grid.frame1Path]: swappedSignature[grid.frame1Path] };
assert.equal(gradeCallchainWorkspace(grid, brokenDrill).failureKind, 'hidden_oracle_failing');

console.log(
  `weiser-runtime-stack-callchain-slice check OK: 10 13-file tasks verified, 30 mutants and a combined grid regression rejected, <=15-line 3-frame slicing & 0 false positives verified, planHash=${digest(plan)}`,
);
