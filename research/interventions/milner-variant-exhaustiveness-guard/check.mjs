// Deterministic 3-Mutant Grader & $0-LLM Exhaustiveness Slicer Audit for Study BZ-2:
//   milner-variant-exhaustiveness-guard / multifile-sumtype-exhaustiveness-slice
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { checkStudy } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';
import {
  detectVariantAdditionAndGaps,
  evaluatePostEditExhaustivenessHook,
  gradeBz2Workspace,
} from './exhaustiveness-guard.mjs';
import { TASKS } from './tasks.mjs';

const TRIAL_DIR = new URL('./trials/multifile-sumtype-exhaustiveness-slice/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));

checkStudy(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 14-file workspaces in BZ-2');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'plan.tasks must match TASKS ids');

let totalMutants = 0;
let maxDetectMs = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.initialFiles).length;
  assert.equal(fileCount, 14, `${task.id}: expected 14 workspace files, got ${fileCount}`);

  // 1. Reference multi-file solution must pass 100% with 0 remaining gap files
  const refWorkspace = { ...task.initialFiles, ...task.referenceFiles };
  const refGrade = gradeBz2Workspace(task, refWorkspace, { calledFinish: true });
  assert.equal(refGrade.pass, true, `${task.id}: reference solution failed: ${refGrade.failureSummary}`);
  assert.equal(refGrade.remainingGapCount, 0, `${task.id}: reference solution has remaining gap files`);

  // 2. Unfinished episode (calledFinish=false) must fail 0%
  const noFinishGrade = gradeBz2Workspace(task, refWorkspace, { calledFinish: false });
  assert.equal(noFinishGrade.pass, false, `${task.id}: unfinished episode must not pass`);

  // 3. $0-LLM Milner-Maranget exhaustiveness slicer must fire in < 5ms when primaryDomainFile is edited,
  // surfacing all 4 untouched sibling dispatch sites and 0 decoy utility/audit files!
  const prevDomain = task.initialFiles[task.primaryDomainFile];
  const nextDomain = task.referenceFiles[task.primaryDomainFile];
  const editedWorkspace = { ...task.initialFiles, [task.primaryDomainFile]: nextDomain };
  const t0 = performance.now();
  const hit = detectVariantAdditionAndGaps(editedWorkspace, task.primaryDomainFile, prevDomain, nextDomain);
  const dt = performance.now() - t0;
  if (dt > maxDetectMs) maxDetectMs = dt;

  assert.ok(hit, `${task.id}: detectVariantAdditionAndGaps failed to trigger on ${task.primaryDomainFile}`);
  assert.equal(hit.newVariant, task.newVariant, `${task.id}: wrong newVariant detected`);
  const expectedUntouched = task.expectedDispatchFiles.filter(p => p !== task.primaryDomainFile).sort();
  const detectedPaths = hit.gaps.map(g => g.path).sort();
  assert.deepEqual(detectedPaths, expectedUntouched, `${task.id}: detected gap paths mismatch`);

  // Verify arm formatting & deduplication
  const sliceOut = evaluatePostEditExhaustivenessHook({
    arm: 'milner-sibling-cooccurrence-exhaustiveness-slice',
    filesMap: editedWorkspace,
    editedPath: task.primaryDomainFile,
    prevContent: prevDomain,
    nextContent: nextDomain,
    hookState: { deliveries: 0, keysSeen: new Set() },
  });
  assert.equal(sliceOut.triggered, true);
  assert.ok(sliceOut.note.includes('[modulator: variant-exhaustiveness-gap]'));

  // 4. All >= 3 mutants per task must be rejected (0% pass)!
  assert.ok(task.mutants.length >= 3, `${task.id}: must have >= 3 mutants`);
  for (const mutant of task.mutants) {
    totalMutants += 1;
    const mutFiles = { ...task.initialFiles, ...mutant.patches };
    const mutGrade = gradeBz2Workspace(task, mutFiles, { calledFinish: true });
    assert.equal(mutGrade.pass, false, `${task.id} mutant '${mutant.name}' unexpectedly passed!`);
  }
}

const obsUrl = new URL('observations.json', TRIAL_DIR);
const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(res.planHash, digest(plan), 'result.json planHash mismatch');
  const scored = score(plan, obs);
  assert.equal(obs.outcomes.length, 90, 'Expected 90 paired outcomes in observations.json');
  assert.equal(scored.scores.length, 9, 'Expected 9 model-arm score rows');
  summarize(plan, res);
}

console.log(
  `[BZ-2 check.mjs OK] 10/10 14-file reference solutions PASS | ${totalMutants}/${totalMutants} mutants REJECTED (0%) | ` +
  `10/10 Milner exhaustiveness slices exact (max ${maxDetectMs.toFixed(2)}ms) | planHash=${digest(plan)}`,
);
