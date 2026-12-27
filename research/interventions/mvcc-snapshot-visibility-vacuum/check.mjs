// Deterministic offline verification for mvcc-snapshot-visibility-vacuum (Study AV-2):
// 1. Verifies all 10 reference OracleClasses pass all 4 MVCC gates directly AND inside single-realm node:vm.
// 2. Verifies all 40 orthogonal negative-control mutants (10 DirtyReadVisibilityBugClass,
//    10 WriteConflictBugClass, 10 HalloweenLoopBugClass, 10 PrematureVacuumBugClass)
//    fail UNIQUELY on their respective gate while passing the other 3 gates!
// 3. Verifies arm prompt builders (direct, mvcc-snapshot-isolation-advice, pg-tuple-visibility-horizon).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildMvccPrompt } from './prompts.mjs';
import { gradeMvccSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze, TRIAL_ID } from './analyze.mjs';

const trialDir = new URL(`./trials/${TRIAL_ID}/`, import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildMvccPrompt(task, 'direct');
  const pAdv = buildMvccPrompt(task, 'mvcc-snapshot-isolation-advice');
  const pPg = buildMvccPrompt(task, 'pg-tuple-visibility-horizon');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pPg);
  assert.ok(pPg.includes('tqual.c') && pPg.includes('OldestXmin'));

  // 1. OracleClass passes all 4 gates directly
  task.runSnapshotVisProbe(task.OracleClass);
  task.runWriteConflictProbe(task.OracleClass);
  task.runHalloweenProbe(task.OracleClass);
  task.runVacuumHorizonProbe(task.OracleClass);

  // 2. DirtyReadVisibilityBugClass fails UNIQUELY on runSnapshotVisProbe
  task.runWriteConflictProbe(task.DirtyReadVisibilityBugClass);
  task.runHalloweenProbe(task.DirtyReadVisibilityBugClass);
  task.runVacuumHorizonProbe(task.DirtyReadVisibilityBugClass);
  let visPassed = false;
  try {
    task.runSnapshotVisProbe(task.DirtyReadVisibilityBugClass);
    visPassed = true;
  } catch {}
  assert.equal(visPassed, false, `Expected DirtyReadVisibilityBugClass to fail snapshotVis probe on ${task.id}`);

  // 3. WriteConflictBugClass fails UNIQUELY on runWriteConflictProbe
  task.runSnapshotVisProbe(task.WriteConflictBugClass);
  task.runHalloweenProbe(task.WriteConflictBugClass);
  task.runVacuumHorizonProbe(task.WriteConflictBugClass);
  let wcPassed = false;
  try {
    task.runWriteConflictProbe(task.WriteConflictBugClass);
    wcPassed = true;
  } catch {}
  assert.equal(wcPassed, false, `Expected WriteConflictBugClass to fail writeConflict probe on ${task.id}`);

  // 4. HalloweenLoopBugClass fails UNIQUELY on runHalloweenProbe
  task.runSnapshotVisProbe(task.HalloweenLoopBugClass);
  task.runWriteConflictProbe(task.HalloweenLoopBugClass);
  task.runVacuumHorizonProbe(task.HalloweenLoopBugClass);
  let halPassed = false;
  try {
    task.runHalloweenProbe(task.HalloweenLoopBugClass);
    halPassed = true;
  } catch {}
  assert.equal(halPassed, false, `Expected HalloweenLoopBugClass to fail halloween probe on ${task.id}`);

  // 5. PrematureVacuumBugClass fails UNIQUELY on runVacuumHorizonProbe
  task.runSnapshotVisProbe(task.PrematureVacuumBugClass);
  task.runWriteConflictProbe(task.PrematureVacuumBugClass);
  task.runHalloweenProbe(task.PrematureVacuumBugClass);
  let vacPassed = false;
  try {
    task.runVacuumHorizonProbe(task.PrematureVacuumBugClass);
    vacPassed = true;
  } catch {}
  assert.equal(vacPassed, false, `Expected PrematureVacuumBugClass to fail vacuumHorizon probe on ${task.id}`);

  // 6. Single-realm node:vm grader check on OracleSource
  const wrapped = `\`\`\`js\n${task.oracleSource}\n\`\`\``;
  const g = gradeMvccSubmission(task, { text: wrapped, cutoff: false });
  assert.equal(g.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${g.failureKind}`);
}

// Scans allow reordered fields, but still require ascending timestamps.
const annotations = TASKS.find(task => task.id === 'mvcc-timeseries-annotation-table');
class ReorderedFields extends annotations.OracleClass {
  scanWindow(...args) {
    return super.scanWindow(...args).map(({ ts, label }) => ({ label, ts }));
  }
}
annotations.runSnapshotVisProbe(ReorderedFields);
assert.throws(() => annotations.runSnapshotVisProbe(class extends ReorderedFields {
  scanWindow(...args) {
    return super.scanWindow(...args).reverse();
  }
}), /aborted del/);

const obsUrl = new URL('./observations.json', trialDir);
const resUrl = new URL('./result.json', trialDir);
if (existsSync(obsUrl) || existsSync(resUrl)) {
  assert.ok(existsSync(obsUrl) && existsSync(resUrl), 'Expected both observations.json and result.json');
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(obs.planHash, planHash);
  assert.equal(res.planHash, planHash);
  const recomputed = analyze(obs);
  assert.deepStrictEqual(recomputed, res);
  assert.deepStrictEqual(res.scores, score(plan, obs).scores);
  summarize(plan, res);
  console.log(
    `check ok: 10 MVCC storage engines (40 gates + 40 orthogonal mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 MVCC storage engines (40 gates + 40 orthogonal mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
