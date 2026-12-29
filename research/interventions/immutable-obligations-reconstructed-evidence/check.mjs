import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan } from '../../trials/registry.mjs';
import {
  createEpisodeSandbox,
  gradeTaskWorkspace,
  runSandboxVerificationCommand,
  writeFilesToDir,
} from './evaluator.mjs';
import { OBLIGATION_TASKS } from './tasks.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

for (const trialId of [
  'ember-immutable-obligations-vs-reconstructed',
  'deepseek-immutable-obligations-vs-reconstructed',
  'ember-reconstructed-obligation-coverage',
  'deepseek-reconstructed-obligation-coverage',
]) {
  const plan = JSON.parse(readFileSync(join(HERE, 'trials', trialId, 'plan.json'), 'utf8'));
  checkPlan(plan);
  assert.deepEqual(
    plan.tasks,
    OBLIGATION_TASKS.map((t) => t.id),
    `Task list mismatch in ${trialId}`,
  );
}

assert.equal(OBLIGATION_TASKS.length, 10, 'Expected 10 obligation tasks');

let mutantsRejected = 0;

for (const task of OBLIGATION_TASKS) {
  assert.equal(Object.keys(task.files).length, 12, `Expected 12 files in ${task.id}`);
  assert.equal(task.oracleClauses.length, 5, `Expected 5 REQ-* oracle clauses in ${task.id}`);

  // 1. Clean brownfield HEAD must pass baseline tests + typecheck, while failing the 5-clause full oracle!
  const headBox = createEpisodeSandbox(task);
  try {
    const baseTest = await runSandboxVerificationCommand(headBox.repoDir, headBox.workbenchDir, 'node --test');
    assert.equal(baseTest.exitCode, 0, `Clean HEAD baseline tests failed on ${task.id}: ${baseTest.stdout}`);
    const tc = await runSandboxVerificationCommand(headBox.repoDir, headBox.workbenchDir, 'npm run typecheck');
    // Note: ob-git-multistore-oid-peel HEAD has a minor bug in resolveRevisionCommand body, not syntax
    assert.equal(tc.exitCode, 0, `Clean HEAD typecheck failed on ${task.id}: ${tc.stdout}`);
    const headGrade = await gradeTaskWorkspace(task, headBox.repoDir, { finished: true, editsApplied: 1 });
    assert.equal(headGrade.pass, false, `Clean HEAD unexpectedly passed full oracle on ${task.id}`);
  } finally {
    headBox.cleanup();
  }

  // 2. Reference patch must pass baseline tests, typecheck, happySmoke, and 5/5 oracle clauses!
  const refBox = createEpisodeSandbox(task, { overlayPatch: task.referencePatch });
  try {
    const refTc = await runSandboxVerificationCommand(refBox.repoDir, refBox.workbenchDir, 'npm run typecheck');
    assert.equal(refTc.exitCode, 0, `Reference typecheck failed on ${task.id}: ${refTc.stdout}`);
    const refGrade = await gradeTaskWorkspace(task, refBox.repoDir, { finished: true, editsApplied: 4 });
    assert.equal(
      refGrade.pass,
      true,
      `Reference failed on ${task.id}: ${refGrade.failureKind} (${refGrade.detail})`,
    );
    assert.equal(refGrade.clausesPassed, 5);
  } finally {
    refBox.cleanup();
  }

  // 3. All 3 obligation-collapsed mutants per task (30 total) must pass baseline tests + typecheck + happySmoke, and fail full oracle!
  const refFiles = { ...task.files, ...task.referencePatch };
  const mutants = task.buildMutants(refFiles);
  assert.equal(mutants.length, 3, `Expected 3 mutants on ${task.id}`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mBox = createEpisodeSandbox(task);
    try {
      writeFilesToDir(mBox.repoDir, mutants[i]);
      const mSuite = await runSandboxVerificationCommand(mBox.repoDir, mBox.workbenchDir, 'node --test');
      assert.equal(mSuite.exitCode, 0, `Mutant ${i + 1} of ${task.id} failed baseline tests: ${mSuite.stdout}`);
      const mTc = await runSandboxVerificationCommand(mBox.repoDir, mBox.workbenchDir, 'npm run typecheck');
      assert.equal(mTc.exitCode, 0, `Mutant ${i + 1} of ${task.id} failed typecheck: ${mTc.stdout}`);
      const mGrade = await gradeTaskWorkspace(task, mBox.repoDir, { finished: true, editsApplied: 4 });
      assert.equal(mGrade.happySmokeOk, true, `Mutant ${i + 1} of ${task.id} failed happySmoke`);
      assert.equal(mGrade.pass, false, `Mutant ${i + 1} of ${task.id} unexpectedly passed 5-clause oracle`);
      mutantsRejected += 1;
      if (task === OBLIGATION_TASKS[0] && i === 0) {
        // Repair edits dependencies in place between F0 and the final grade.
        writeFilesToDir(mBox.repoDir, refFiles);
        const repaired = await gradeTaskWorkspace(task, mBox.repoDir);
        assert.equal(repaired.pass, true, `Same-directory repair used stale modules: ${repaired.detail}`);
        assert.equal(repaired.clausesPassed, 5);
      }
    } finally {
      mBox.cleanup();
    }
  }
}

console.log(
  `immutable-obligations-reconstructed-evidence check passed (10 12-file brownfield tasks, 50/50 REQ-* oracle clauses verified, ${mutantsRejected}/30 obligation-collapsed mutants rejected).`,
);
