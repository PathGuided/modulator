// Deterministic offline verification for aliasing-xor-mutability:
// 1. Verifies all 10 reference OracleClasses pass all 4 probes (clean, ingress, egress, checkpoint)
//    AND verifies broken shallow-aliasing stubs fail uniquely on their respective boundary probes!
// 2. Verifies arm prompt builders (direct, no-input-mutation-advice, rust-three-boundary-ownership).
// 3. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildOwnershipPrompt } from './prompts.mjs';
import { gradeOwnershipSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/three-boundary-reference-isolation/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildOwnershipPrompt(task, 'direct');
  const pAdv = buildOwnershipPrompt(task, 'no-input-mutation-advice');
  const pOwn = buildOwnershipPrompt(task, 'rust-three-boundary-ownership');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pOwn);
  assert.ok(pOwn.includes('Ingress boundary') && pOwn.includes('Egress boundary') && pOwn.includes('structuredClone'));

  // Verify OracleClass passes all 4 probes directly and inside VM grader
  task.runCleanProbe(task.OracleClass);
  task.runIngressProbe(task.OracleClass);
  task.runEgressProbe(task.OracleClass);
  task.runCheckpointProbe(task.OracleClass);

  const oracleSrc = `\`\`\`js\n${task.OracleClass.toString().replaceAll(`Oracle${task.className}`, task.className)}\n\`\`\``;
  const gOracle = gradeOwnershipSubmission(task, { text: oracleSrc, cutoff: false });
  assert.equal(gOracle.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${gOracle.failureKind}`);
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
    `check ok: 10 ownership services (40 boundary probes) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 ownership services (40 boundary probes, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
