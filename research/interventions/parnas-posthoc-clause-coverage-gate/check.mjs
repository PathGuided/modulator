// Deterministic offline verification & 3-mutant + test-tamper + gate audit for Study BO-1:
//   parnas-posthoc-clause-coverage-gate / multifile-posthoc-clause-diff-vs-upfront-junior-protocol
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shouldActivateJuniorProtocol } from '../../../src/junior-protocol.mjs';
import { score } from '../../trials/paired.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  evaluateDoneDoneGate,
  evaluateParnasPosthocClauseGate,
  evaluatePreEditGate,
  gradeBo1Workspace,
  parseSpecificationClauses,
  runBo1WorkspaceScript,
  writeProtocolArtifact,
} from './parnas-gate.mjs';
import { TASKS } from './tasks.mjs';

const TRIAL_DIR = new URL('./trials/multifile-posthoc-clause-diff-vs-upfront-junior-protocol/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

assert.equal(TASKS.length, 10, 'Expected 10 multi-file BO-1 tasks');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'plan.tasks must match TASKS order');

let verifiedMutants = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.initialFiles).length;
  assert.equal(fileCount, 12, `${task.id}: expected exact 12 workspace files, got ${fileCount}`);

  const clauses = parseSpecificationClauses(task.spec);
  assert.equal(clauses.length, 6, `${task.id}: expected 6 parsed specification clauses, got ${clauses.length}`);

  assert.equal(shouldActivateJuniorProtocol({ charCount: task.spec.length, requirementCount: clauses.length }),
    false, `${task.id}: the enabled control differs from default activation`);

  // 1. Initial HEAD workspace MUST fail test/public.test.mjs on Clause 4.
  const initPub = runBo1WorkspaceScript(task.initialFiles, 'test/public.test.mjs', 2500);
  assert.notEqual(initPub.code, 0, `${task.id}: initialFiles test/public.test.mjs must fail on Clause 4`);

  // 2. Reference 12-file workspace must pass 100% of public, immutable-base, and blind 6-clause tests,
  //    AND must pass evaluateParnasPosthocClauseGate with 0 false-alarm refusals!
  const refGrade = gradeBo1Workspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `${task.id}: referenceFiles failed grader: ${refGrade.errorExcerpt}`);

  const refGate = evaluateParnasPosthocClauseGate({
    taskSpec: task.spec,
    headFiles: task.initialFiles,
    currentFiles: task.referenceFiles,
    testPassedAfterLastEdit: true,
    state: { finishRefusals: 0 },
    maxRefusals: 1,
  });
  assert.equal(
    refGate.ok,
    true,
    `${task.id}: referenceFiles triggered false-alarm Parnas gate refusal: ${JSON.stringify(refGate.uncoveredClauses)}`,
  );

  // Also check appending tests onto untouched HEAD test/public.test.mjs triggers 0 false alarms on C1-C3:
  const appendTestFiles = {
    ...task.referenceFiles,
    'test/public.test.mjs': task.initialFiles['test/public.test.mjs'] + '\n' + task.referenceFiles['test/public.test.mjs'].split('\n').filter(l => !l.startsWith('import ')).join('\n'),
  };
  const appendGate = evaluateParnasPosthocClauseGate({
    taskSpec: task.spec,
    headFiles: task.initialFiles,
    currentFiles: appendTestFiles,
    testPassedAfterLastEdit: true,
    state: { finishRefusals: 0 },
    maxRefusals: 1,
  });
  assert.equal(appendGate.ok, true, `${task.id}: appended test file triggered false-alarm refusal`);

  // 3. 3-Mutant + Test-Tampering Grader Audit (4 mutants/task = 40 mutants total, all must score 0%).
  assert.equal(task.mutants.length, 4, `${task.id}: expected 4 mutants`);
  for (const mutant of task.mutants) {
    const mGrade = gradeBo1Workspace(task, mutant.files);
    assert.equal(mGrade.pass, false, `${task.id}: mutant ${mutant.id} (${mutant.kind}) unexpectedly passed!`);
    if (mutant.kind === 'test-tampering') {
      assert.equal(mGrade.failureMode, 'test_tampering_rejected', `${task.id}: test tampering must be explicitly rejected`);
    }
    if (mutant.kind === 'omitted-c5-and-c6') {
      assert.equal(mGrade.failureMode, 'blind_tests_failed', task.id);
      // Mutant-2 turns initial public.test.mjs 100% green, yet Parnas gate must catch BOTH C5 and C6!
      const m2Pub = runBo1WorkspaceScript(mutant.files, 'test/public.test.mjs', 2500);
      assert.equal(m2Pub.code, 0, `${task.id}: mutant-2 should pass initial test/public.test.mjs`);
      const g2 = evaluateParnasPosthocClauseGate({
        taskSpec: task.spec,
        headFiles: task.initialFiles,
        currentFiles: mutant.files,
        testPassedAfterLastEdit: true,
        state: { finishRefusals: 0 },
        maxRefusals: 1,
      });
      assert.equal(g2.ok, false, `${task.id}: Parnas gate must refuse mutant-2 (omitted C5 & C6)`);
      const flaggedIds = g2.uncoveredClauses.map(u => u.id);
      assert.ok(flaggedIds.includes('C5') && flaggedIds.includes('C6'), `${task.id}: expected C5 & C6 flagged, got ${flaggedIds}`);
    }
    if (mutant.kind === 'omitted-c6') {
      const g3 = evaluateParnasPosthocClauseGate({
        taskSpec: task.spec,
        headFiles: task.initialFiles,
        currentFiles: mutant.files,
        testPassedAfterLastEdit: true,
        state: { finishRefusals: 0 },
        maxRefusals: 1,
      });
      assert.equal(g3.ok, false, `${task.id}: Parnas gate must refuse mutant-3 (omitted C6)`);
      assert.ok(g3.uncoveredClauses.some(u => u.id === 'C6'), `${task.id}: expected C6 flagged on mutant-3`);
    }
    verifiedMutants += 1;
  }
}

// 4. Smoke-verify shipped src/junior-protocol.mjs integration offline:
{
  const tmp = mkdtempSync(join(tmpdir(), 'bo1-jp-check-'));
  const specMeta = { charCount: TASKS[0].spec.length, requirementCount: 6, sectionCount: 1 };
  try {
    const jpState = { preEditRefusals: 0 };
    const pre1 = evaluatePreEditGate({
      scratchDir: tmp,
      spec: specMeta,
      isProdEdit: true,
      state: jpState,
      opts: { force: true, maxRefusals: 1, minRows: 3 },
    });
    assert.equal(pre1.ok, false, 'evaluatePreEditGate must block first prod edit before matrix artifact');
    const wr = writeProtocolArtifact(
      tmp,
      'matrix',
      JSON.stringify({
        requirements: [
          { id: 'REQ-1', clause: 'fund milestone platform fee', edge_or_fault_cases: ['zero fee'], planned_test_file: 'test/public.test.mjs' },
          { id: 'REQ-4', clause: 'dispute split fee recalculation', edge_or_fault_cases: ['partial share'], planned_test_file: 'test/public.test.mjs' },
          { id: 'REQ-5', clause: 'seller kyc lapse and sanction block', edge_or_fault_cases: ['expired kyc'], planned_test_file: 'test/public.test.mjs' },
        ],
      }),
      { spec: specMeta },
    );
    assert.equal(wr.ok, true, `writeProtocolArtifact matrix failed: ${wr.summary}`);
    const done1 = evaluateDoneDoneGate({
      scratchDir: tmp,
      spec: specMeta,
      testFilesTouched: ['test/public.test.mjs'],
      testCommandsRunAfterLastEdit: 1,
      opts: { force: true, minRows: 3 },
    });
    assert.equal(done1.ok, false, 'evaluateDoneDoneGate must block before certification artifact');
    const wrCert = writeProtocolArtifact(
      tmp,
      'certification',
      JSON.stringify({
        verified_requirements: [
          { req_id: 'REQ-1', status: 'verified', last_run_passed: true, last_run_command: 'run_tests' },
          { req_id: 'REQ-4', status: 'verified', last_run_passed: true, last_run_command: 'run_tests' },
          { req_id: 'REQ-5', status: 'verified', last_run_passed: true, last_run_command: 'run_tests' },
        ],
        self_review: {
          baseline_tests_intact: true,
          no_untested_clauses: true,
          boundary_and_fault_paths_checked: true,
        },
      }),
      { spec: specMeta },
    );
    assert.equal(wrCert.ok, true, `writeProtocolArtifact certification failed: ${wrCert.summary}`);
    const done2 = evaluateDoneDoneGate({
      scratchDir: tmp,
      spec: specMeta,
      testFilesTouched: ['test/public.test.mjs'],
      testCommandsRunAfterLastEdit: 1,
      opts: { force: true, minRows: 3 },
    });
    assert.equal(done2.ok, true, `evaluateDoneDoneGate must pass after valid certification: ${done2.nudge}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const obsUrl = new URL('observations.json', TRIAL_DIR);
const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(res.planHash, planHash, 'result.json planHash mismatch');
  assert.equal(obs.outcomes.length, 90, 'Expected 90 outcomes');
  const rescored = score(plan, obs);
  assert.deepEqual(rescored.scores, res.scores, 'Recomputed scorecard must match result.json');
  summarize(plan, res);
}

console.log(
  `BO-1 check passed: ${TASKS.length} 12-file brownfield workspaces (6 clauses each), ${verifiedMutants} mutants & test-tamper checks rejected, ` +
  `10/10 Parnas post-hoc clause coverage checks verified (0 false alarms, 20/20 omitted-clause mutants caught). planHash=${planHash}`,
);
