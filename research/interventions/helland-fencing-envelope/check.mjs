// Deterministic offline verification for helland-fencing-envelope:
// 1. Verifies all 10 reference OracleClasses pass all 4 probes (40 probes total) both directly and inside the VM grader,
//    AND verifies broken variants (e.g. fingerprinting env.traceId or omitting methodName) fail their respective probes!
// 2. Verifies arm prompt builders (direct, distributed-retry-advice, helland-envelope-middleware).
// 3. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { gradeHellandSubmission } from './grader.mjs';
import { buildHellandPrompt } from './prompts.mjs';
import { TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/rpc-envelope-fencing-isolation/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildHellandPrompt(task, 'direct');
  const pAdv = buildHellandPrompt(task, 'distributed-retry-advice');
  const pHel = buildHellandPrompt(task, 'helland-envelope-middleware');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pHel);
  assert.ok(pHel.includes('Stage 1') && pHel.includes('_executeRpc') && pHel.includes('structuredClone'));

  // 1. Direct host verification of OracleClass across all 4 probes
  task.runCleanProbe(task.OracleClass);
  task.runReplayProbe(task.OracleClass);
  task.runConflictProbe(task.OracleClass);
  task.runFencingRollbackProbe(task.OracleClass);

  // 2. VM grader verification of OracleClass
  const oracleSrc = task.OracleClass.toString().replaceAll(`Oracle${task.className}`, task.className);
  const gOracle = gradeHellandSubmission(task, { text: `\`\`\`js\n${oracleSrc}\n\`\`\``, cutoff: false });
  assert.equal(gOracle.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${gOracle.failureKind}`);

  // 3. Negative probe sensitivity: verify omitting `method` from `{ method, req }` fingerprint fails crossMethodConflictOk!
  const noMethodSrc = oracleSrc.replace('this._canon({ method, req })', 'this._canon({ req })');
  const gNoMethod = gradeHellandSubmission(task, { text: `\`\`\`js\n${noMethodSrc}\n\`\`\``, cutoff: false });
  assert.equal(gNoMethod.mark, 'F');
  assert.equal(gNoMethod.crossMethodConflictOk, false, `Expected crossMethodConflictOk=false on ${task.id}`);

  // 4. Negative probe sensitivity: verify including `env` in fingerprint fails replayPrecedenceOk!
  const headerLeakSrc = oracleSrc.replace('this._canon({ method, req })', 'this._canon({ method, env, req })');
  const gHeaderLeak = gradeHellandSubmission(task, { text: `\`\`\`js\n${headerLeakSrc}\n\`\`\``, cutoff: false });
  assert.equal(gHeaderLeak.mark, 'F');
  assert.equal(gHeaderLeak.replayPrecedenceOk, false, `Expected replayPrecedenceOk=false on ${task.id}`);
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
    `check ok: 10 distributed RPC services (40 probes + 20 negative trap checks) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 distributed RPC services (40 probes + 20 negative trap checks, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
