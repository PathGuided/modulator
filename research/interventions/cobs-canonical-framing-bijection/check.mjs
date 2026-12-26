// Deterministic offline verification for cobs-canonical-framing-bijection:
// 1. Verifies all 10 reference OracleClasses pass all 4 streaming gates directly AND inside single-realm node:vm.
// 2. Verifies all 30 orthogonal negative-control mutants (10 ChunkSplitBugClass, 10 ResyncCascadeBugClass,
//    10 OverheadStuffingBugClass) fail UNIQUELY on their respective gate while passing the other 3 gates!
// 3. Verifies arm prompt builders (direct, stream-framing-resync-advice, cobs-zero-free-state-framer).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildCobsPrompt } from './prompts.mjs';
import { gradeCobsSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/delimiter-free-stream-framing-and-resync/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildCobsPrompt(task, 'direct');
  const pAdv = buildCobsPrompt(task, 'stream-framing-resync-advice');
  const pCob = buildCobsPrompt(task, 'cobs-zero-free-state-framer');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pCob);
  assert.ok(pCob.includes('Cheshire & Baker (1999)') && pCob.includes('COBS'));

  // 1. OracleClass passes all 4 gates directly
  task.runBijectionProbe(task.OracleClass);
  task.runChunkSplitProbe(task.OracleClass);
  task.runResyncProbe(task.OracleClass);
  task.runOverheadSpeedProbe(task.OracleClass);

  // 2. ChunkSplitBugClass fails UNIQUELY on runChunkSplitProbe
  task.runBijectionProbe(task.ChunkSplitBugClass);
  task.runResyncProbe(task.ChunkSplitBugClass);
  task.runOverheadSpeedProbe(task.ChunkSplitBugClass);
  let splitPassed = false;
  try {
    task.runChunkSplitProbe(task.ChunkSplitBugClass);
    splitPassed = true;
  } catch {}
  assert.equal(splitPassed, false, `Expected ChunkSplitBugClass to fail chunkSplit probe on ${task.id}`);

  // 3. ResyncCascadeBugClass fails UNIQUELY on runResyncProbe
  task.runBijectionProbe(task.ResyncCascadeBugClass);
  task.runChunkSplitProbe(task.ResyncCascadeBugClass);
  task.runOverheadSpeedProbe(task.ResyncCascadeBugClass);
  let resyncPassed = false;
  try {
    task.runResyncProbe(task.ResyncCascadeBugClass);
    resyncPassed = true;
  } catch {}
  assert.equal(resyncPassed, false, `Expected ResyncCascadeBugClass to fail resync probe on ${task.id}`);

  // 4. OverheadStuffingBugClass fails UNIQUELY on runOverheadSpeedProbe
  task.runBijectionProbe(task.OverheadStuffingBugClass);
  task.runChunkSplitProbe(task.OverheadStuffingBugClass);
  task.runResyncProbe(task.OverheadStuffingBugClass);
  let ovhPassed = false;
  try {
    task.runOverheadSpeedProbe(task.OverheadStuffingBugClass);
    ovhPassed = true;
  } catch {}
  assert.equal(ovhPassed, false, `Expected OverheadStuffingBugClass to fail overhead/speed probe on ${task.id}`);

  // 5. Single-realm node:vm grader check on OracleSource
  const wrapped = `\`\`\`js\n${task.oracleSource}\n\`\`\``;
  const g = gradeCobsSubmission(task, { text: wrapped, cutoff: false });
  assert.equal(g.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${g.failureKind}`);
}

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
    `check ok: 10 streaming framers (40 gates + 30 orthogonal mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 streaming framers (40 gates + 30 orthogonal mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
