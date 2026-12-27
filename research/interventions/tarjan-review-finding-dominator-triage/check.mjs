// Deterministic 3-Mutant Grader & $0-LLM Import-Dominator Collapse Audit for Study BZ-1:
//   tarjan-review-finding-dominator-triage / multifile-dominator-finding-collapse-vs-refusal
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { checkStudy } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';
import {
  collapseFindingsByImportDominators,
  gradeBz1Workspace,
  renderBuilderReviewPrompt,
} from './tarjan-triage.mjs';
import { TASKS } from './tasks.mjs';

const TRIAL_DIR = new URL('./trials/multifile-dominator-finding-collapse-vs-refusal/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));

checkStudy(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 14-file workspaces in BZ-1');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'plan.tasks must match TASKS ids');

let totalMutants = 0;
let maxCollapseMs = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.initialFiles).length;
  assert.equal(fileCount, 14, `${task.id}: expected 14 workspace files, got ${fileCount}`);

  // 1. Reference multi-file repair solution must pass 100% with 0 caller shims
  const refFiles = { ...task.initialFiles, ...task.referenceFiles };
  const refGrade = gradeBz1Workspace(task, refFiles, { calledFinish: true });
  assert.equal(refGrade.pass, true, `${task.id}: reference failed: ${refGrade.failureSummary}`);
  assert.equal(refGrade.downstreamBandAidShims, 0, `${task.id}: reference modified healthy callers`);

  // 2. Unfinished episode (calledFinish=false) must fail 0%
  const noFin = gradeBz1Workspace(task, refFiles, { calledFinish: false });
  assert.equal(noFin.pass, false, `${task.id}: unfinished episode must not pass`);

  // 3. $0-LLM Lengauer-Tarjan 2-hop import-dominator collapse must fold all 3 downstream caller
  //    findings into Root 1 while preserving 100% of independent disconnected root paths!
  const t0 = performance.now();
  const collapsed = collapseFindingsByImportDominators(task.initialFiles, task.r0);
  const dt = performance.now() - t0;
  if (dt > maxCollapseMs) maxCollapseMs = dt;

  assert.equal(collapsed.foldedDownstreamCount, 3, `${task.id}: expected 3 folded downstream findings`);
  assert.deepEqual(
    collapsed.preservedRootPaths.sort(),
    [...task.rootPaths].sort(),
    `${task.id}: preserved root dominator paths mismatch`,
  );

  // Verify stock formatReviewFindingsForBuilder renders cleanly with disk anchors
  const rendered = renderBuilderReviewPrompt(task.initialFiles, collapsed.collapsedReview);
  assert.ok(rendered.includes('[modulator review: needs-fix]'), `${task.id}: missing review header`);
  assert.ok(rendered.includes('Import-Dominator Cascade'), `${task.id}: missing folded cascade note`);

  // 4. All >= 3 mutants per task must be rejected (0% pass)!
  assert.ok(task.mutants.length >= 3, `${task.id}: must have >= 3 mutants`);
  for (const mutant of task.mutants) {
    totalMutants += 1;
    const mutFiles = { ...task.initialFiles, ...mutant.patches };
    const mutGrade = gradeBz1Workspace(task, mutFiles, { calledFinish: true });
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
  `[BZ-1 check.mjs OK] 10/10 14-file reference solutions PASS | ${totalMutants}/${totalMutants} mutants REJECTED (0%) | ` +
  `10/10 2-hop Tarjan dominator collapses exact (0 independent roots dropped, max ${maxCollapseMs.toFixed(2)}ms) | planHash=${digest(plan)}`,
);
