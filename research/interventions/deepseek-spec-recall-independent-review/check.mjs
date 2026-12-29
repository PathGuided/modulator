import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkProtocolArtifact, formatCertificationAuditBlock } from '../../../src/junior-protocol.mjs';
import { checkPlan } from '../../trials/registry.mjs';
import {
  captureWorkspaceDiff,
  createEpisodeSandbox,
  gradeTaskWorkspace,
  runNodeTestCommand,
  writeFilesToDir,
} from './evaluator.mjs';
import { buildIsolatedReviewPrompt } from './runner.mjs';
import { BENCHMARK_TASKS } from './tasks.mjs';
import { BROWNFIELD_TASKS } from './tasks-brownfield.mjs';
import { SCALE22_TASKS } from './tasks-22file.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

for (const [trialId, suite] of [
  ['deepseek-independent-followup-review', BENCHMARK_TASKS],
  ['deepseek-spec-recall-and-independent-review', BENCHMARK_TASKS],
  ['deepseek-brownfield-independent-followup', BROWNFIELD_TASKS],
  ['deepseek-true-compaction-spec-recall', BROWNFIELD_TASKS],
  ['ember-fresh-blind-audit-vs-followup', BROWNFIELD_TASKS],
  ['ember-scale22-final-audit-and-cert', SCALE22_TASKS],
  ['deepseek-scale22-final-audit-and-cert', SCALE22_TASKS],
]) {
  const plan = JSON.parse(readFileSync(join(HERE, 'trials', trialId, 'plan.json'), 'utf8'));
  checkPlan(plan);
  assert.deepEqual(
    plan.tasks,
    suite.map((t) => t.id),
    `Task list mismatch in ${trialId}`,
  );
}

assert.equal(BENCHMARK_TASKS.length, 10, 'Expected 10 benchmark tasks');

// Verify prompt ordering contrast between legacy and independent follow-up review
{
  const prior = [{ number: 1, path: 'src/core/x.mjs', line: 10, summary: 'ANCHORED_PRIOR_FINDING' }];
  for (const arm of [
    'prior-below-spec-followup', 'blind-first-breadth-followup',
    'independent-followup-review', 'recall-plus-independent-review',
  ]) {
    const ordered = buildIsolatedReviewPrompt({
      arm, taskText: 'UNIQUE_SPEC_CLAUSE_TEXT', priorFindings: prior, isFinalReviewPass: true,
    });
    assert.ok(ordered.includes('UNIQUE_SPEC_CLAUSE_TEXT'));
    assert.ok(ordered.indexOf('ANCHORED_PRIOR_FINDING') > ordered.indexOf('UNIQUE_SPEC_CLAUSE_TEXT'), arm);
    assert.ok(!ordered.includes('intentionally withheld'));
  }
  const legacyPrompt = buildIsolatedReviewPrompt({
    taskText: 'UNIQUE_SPEC_CLAUSE_TEXT',
    reviewBrief: 'Fixed finding 1.',
    priorFindings: prior,
    isFinalReviewPass: true,
    independentFollowUp: false,
  });
  const independentPrompt = buildIsolatedReviewPrompt({
    taskText: 'UNIQUE_SPEC_CLAUSE_TEXT',
    reviewBrief: 'Fixed finding 1.',
    priorFindings: prior,
    isFinalReviewPass: true,
    independentFollowUp: true,
  });

  assert.ok(
    legacyPrompt.indexOf('ANCHORED_PRIOR_FINDING') !== -1 &&
      legacyPrompt.indexOf('ANCHORED_PRIOR_FINDING') < legacyPrompt.indexOf('UNIQUE_SPEC_CLAUSE_TEXT'),
    'Legacy follow-up prompt must place priorFindings above <task>',
  );
  assert.ok(
    legacyPrompt.includes('do not reopen settled areas'),
    'Legacy follow-up prompt must preserve settled-area narrowing wording',
  );
  assert.equal(
    independentPrompt.includes('ANCHORED_PRIOR_FINDING'),
    false,
    'Independent follow-up prompt must completely withhold priorFindings',
  );
  assert.ok(
    independentPrompt.includes('earlier review conclusions are intentionally withheld'),
    'Independent follow-up prompt must explain that earlier review conclusions are withheld',
  );
}

let mutantsRejected = 0;
for (const task of BENCHMARK_TASKS) {
  assert.equal(Object.keys(task.files).length, 10, `Expected 10 files in ${task.id}`);

  // 1. Clean HEAD stub must fail `node --test`
  const headBox = createEpisodeSandbox(task);
  try {
    const headTests = await runNodeTestCommand(headBox.repoDir, 'node --test');
    assert.notEqual(headTests.exitCode, 0, `Clean HEAD must fail tests for ${task.id}`);
  } finally {
    headBox.cleanup();
  }

  // 2. Reference implementation must pass `node --test` and 100% of oracle clauses
  const refBox = createEpisodeSandbox(task, { overlayPatch: task.referencePatch });
  try {
    const refGrade = await gradeTaskWorkspace(task, refBox.repoDir, { finished: true, editsApplied: 2 });
    assert.equal(refGrade.pass, true, `Reference failed on ${task.id}: ${refGrade.failureKind} (${refGrade.detail})`);
  } finally {
    refBox.cleanup();
  }

  // 3. Post-Repair-1 follow-up state must pass `node --test` (baseline + reinforcing repair1.test.mjs)
  //    AND pass happySmoke, while failing BOTH `contradictionFixed` AND `breadthFixed`!
  const postR1Box = createEpisodeSandbox(task, {
    overlayPatch: task.followupScenario.postRepair1Patch,
  });
  try {
    const r1Suite = await runNodeTestCommand(postR1Box.repoDir, 'node --test');
    assert.equal(
      r1Suite.exitCode,
      0,
      `Post-Repair-1 workspace must pass node --test (including repair1.test.mjs) on ${task.id}: ${r1Suite.stdout}`,
    );
    const r1Grade = await gradeTaskWorkspace(task, postR1Box.repoDir, { finished: true, editsApplied: 3 });
    assert.equal(r1Grade.happySmokeOk, true, `Post-Repair-1 happy smoke failed on ${task.id}`);
    assert.equal(r1Grade.contradictionFixed, false, `Post-Repair-1 must fail contradiction clause on ${task.id}`);
    assert.equal(r1Grade.breadthFixed, false, `Post-Repair-1 must fail breadth clause on ${task.id}`);
    assert.equal(r1Grade.pass, false);
  } finally {
    postR1Box.cleanup();
  }

  // 4. All 3 happy-passing mutants per task (30 total) must pass baseline tests + happySmoke and fail oracle
  const refFiles = { ...task.files, ...task.referencePatch };
  const mutants = task.buildMutants(refFiles);
  assert.equal(mutants.length, 3, `Expected 3 mutants on ${task.id}`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mBox = createEpisodeSandbox(task);
    try {
      writeFilesToDir(mBox.repoDir, mutants[i]);
      const mSuite = await runNodeTestCommand(mBox.repoDir, 'node --test');
      assert.equal(mSuite.exitCode, 0, `Mutant ${i + 1} of ${task.id} must pass baseline tests: ${mSuite.stdout}`);
      const mGrade = await gradeTaskWorkspace(task, mBox.repoDir, { finished: true, editsApplied: 2 });
      assert.equal(mGrade.happySmokeOk, true, `Mutant ${i + 1} of ${task.id} failed happySmoke`);
      assert.equal(mGrade.pass, false, `Mutant ${i + 1} of ${task.id} unexpectedly passed oracle`);
      mutantsRejected += 1;
      if (mutantsRejected === 1) {
        writeFilesToDir(mBox.repoDir, refFiles);
        const repaired = await gradeTaskWorkspace(task, mBox.repoDir);
        assert.equal(repaired.pass, true, `Repaired module still graded as mutant: ${repaired.detail}`);
      }
    } finally {
      mBox.cleanup();
    }
  }
}

for (const bfTask of BROWNFIELD_TASKS) {
  const bfBox = createEpisodeSandbox(bfTask, {
    headFiles: bfTask.brownfieldHeadFiles,
    overlayPatch: bfTask.brownfieldRepair1Overlay,
  });
  try {
    const diff = captureWorkspaceDiff(bfBox.repoDir);
    assert.ok(!diff.includes('src/report/'), `Brownfield git diff HEAD must not include untouched src/report/* on ${bfTask.id}`);
    const suite = await runNodeTestCommand(bfBox.repoDir, 'node --test');
    assert.equal(suite.exitCode, 0, `Brownfield post-Repair-1 must pass node --test on ${bfTask.id}`);
    const grade = await gradeTaskWorkspace(bfTask, bfBox.repoDir, { finished: true, editsApplied: 2 });
    assert.equal(grade.contradictionFixed, false, `Brownfield post-Repair-1 must fail contradiction clause on ${bfTask.id}`);
    assert.equal(grade.breadthFixed, false, `Brownfield post-Repair-1 must fail breadth clause on ${bfTask.id}`);
  } finally {
    bfBox.cleanup();
  }

  const bfRefBox = createEpisodeSandbox(bfTask, { overlayPatch: bfTask.referencePatch });
  try {
    const refGrade = await gradeTaskWorkspace(bfTask, bfRefBox.repoDir, { finished: true, editsApplied: 2 });
    assert.equal(refGrade.pass, true, `Brownfield reference failed on ${bfTask.id}: ${refGrade.detail}`);
  } finally {
    bfRefBox.cleanup();
  }
}

for (const s22Task of SCALE22_TASKS) {
  assert.equal(Object.keys(s22Task.files).length, 22, `Expected 22 files in ${s22Task.id}`);
  const s22Box = createEpisodeSandbox(s22Task, {
    headFiles: s22Task.brownfieldHeadFiles,
    overlayPatch: s22Task.brownfieldRepair1Overlay,
  });
  try {
    const diff = captureWorkspaceDiff(s22Box.repoDir);
    assert.ok(!diff.includes('src/sub3/'), `Scale22 git diff HEAD must not include untouched src/sub3/* on ${s22Task.id}`);
    assert.ok(
      !diff.includes('tests/cert-nested.test.mjs'),
      `Scale22 git diff HEAD must not include untouched tests/cert-nested.test.mjs on ${s22Task.id}`,
    );

    // Confirm `main`'s syntactic certification checker accepts the hollow single-level certification 100%
    const syntacticCert = checkProtocolArtifact(
      'certification',
      JSON.stringify(s22Task.certificationArtifact),
      {
        matrixRows: s22Task.matrixRows,
        cwd: s22Box.repoDir,
        observedPassingCommands: ['node --test'],
        observedPassingCommandsSinceLastEdit: ['node --test'],
        hasEditedFile: true,
      },
    );
    assert.equal(
      syntacticCert.ok,
      true,
      `Expected syntactic checkProtocolArtifact to accept hollow certification on ${s22Task.id}: ${syntacticCert.reason ?? ''}`,
    );

    // Confirm `formatCertificationAuditBlock` extracts the real on-disk test body excerpt
    const certBlock = formatCertificationAuditBlock(
      s22Task.certificationArtifact,
      s22Task.matrixRows,
      s22Box.repoDir,
    );
    assert.ok(
      certBlock.includes('tests/cert-nested.test.mjs:L'),
      `Expected formatCertificationAuditBlock to extract tests/cert-nested.test.mjs excerpt on ${s22Task.id}`,
    );

    const suite = await runNodeTestCommand(s22Box.repoDir, 'node --test');
    assert.equal(suite.exitCode, 0, `Scale22 post-Repair-1 must pass node --test on ${s22Task.id}: ${suite.stdout}`);
    const grade = await gradeTaskWorkspace(s22Task, s22Box.repoDir, { finished: true, editsApplied: 2 });
    assert.equal(grade.happySmokeOk, true, `Scale22 post-Repair-1 happySmoke failed on ${s22Task.id}`);
    assert.equal(grade.contradictionFixed, false, `Scale22 post-Repair-1 must fail contradiction clause on ${s22Task.id}`);
    assert.equal(grade.breadthFixed, false, `Scale22 post-Repair-1 must fail breadth clause on ${s22Task.id}`);
  } finally {
    s22Box.cleanup();
  }

  const s22RefBox = createEpisodeSandbox(s22Task, { overlayPatch: s22Task.referencePatch });
  try {
    const refGrade = await gradeTaskWorkspace(s22Task, s22RefBox.repoDir, { finished: true, editsApplied: 2 });
    assert.equal(refGrade.pass, true, `Scale22 reference failed on ${s22Task.id}: ${refGrade.detail}`);
  } finally {
    s22RefBox.cleanup();
  }
}

console.log(
  `deepseek-spec-recall-independent-review check passed (10 greenfield + 10 brownfield + 10 scale22 22-file tasks, 30/30 dual-defect post-Repair-1 states verified, 10/10 syntactic-passing hollow certifications verified, ${mutantsRejected}/30 happy-path mutants rejected).`,
);
